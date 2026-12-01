# Running your own copy of ghfstats

This guide covers deploying ghfstats yourself, how it's put together, and how to work on the code.
If you only want to use it, go to [ghfstats.vercel.app](https://ghfstats.vercel.app).

- [Modes](#modes)
- [Deploy to Vercel](#deploy-to-vercel)
- [Environment variables](#environment-variables)
- [Local development](#local-development)
- [Architecture](#architecture)
- [Daily snapshots](#daily-snapshots)
- [Limits](#limits)
- [Following and unfollowing](#following-and-unfollowing)

## Modes

ghfstats runs in one of three modes, depending on how it's served:

| Mode | When | What you get |
| --- | --- | --- |
| Quick look | Sign-in set up, visitor signed out | Counts and a few accounts per list, fetched from GitHub by the browser |
| Signed in | After "Continue with GitHub" | Full lists, daily snapshots, history, insights, follow and unfollow |
| Browser only | `public/` served with no sign-in set up | Full lists, snapshots in localStorage, optional personal token |

The site is static files in `public/` plus serverless functions in `api/`, with no build step. Any static host can serve
`public/` on its own in browser-only mode.

## Deploy to Vercel

1. **Fork and import** the repo at [vercel.com/new](https://vercel.com/new) (framework preset "Other", no build command).
   Everything except sign-in works at this point.
2. **Create a GitHub App** (Settings → Developer settings → GitHub Apps → New GitHub App):
   - Callback URL: `https://<your-site>/api/auth/callback`
   - Keep "Expire user authorization tokens" on, and untick the webhook's "Active"
   - Account permissions → **Followers: Read and write** (needed only for unfollow and follow back)
   - Where can this GitHub App be installed: **Any account**
   - Setup URL: `https://<your-site>/dashboard?installed=1`, with **Redirect on update** ticked
   - Leave "Request user authorization (OAuth) during installation" off
   - Generate a client secret
3. **Add a database:** in the Vercel project, Storage → Create Database → Neon. That sets `DATABASE_URL`.
   Any Postgres works. Tables are created on first use.
4. **Set the [environment variables](#environment-variables)** for Production and Preview, then redeploy.
5. **Replace the legal pages.** `public/privacy.html` and `public/terms.html` name the operator of ghfstats.vercel.app.
   Rewrite them for yourself, your hosting providers and your jurisdiction.

The daily snapshot job runs at 02:30 UTC through Vercel Queues, with nothing extra to set up. See
[Daily snapshots](#daily-snapshots).

## Environment variables

| Variable | Required | Value |
| --- | --- | --- |
| `GITHUB_CLIENT_ID` | For sign-in | The App's client ID |
| `GITHUB_CLIENT_SECRET` | For sign-in | The App's client secret |
| `AUTH_SECRET` | For sign-in | 32+ random characters (`openssl rand -base64 48`). Changing it signs everyone out. |
| `DATABASE_URL` | For sign-in | Set by the Neon integration (`POSTGRES_URL` also works) |
| `CRON_SECRET` | For daily snapshots | Any random string |
| `GITHUB_APP_SLUG` | For follow and unfollow | The App's name in `github.com/apps/<slug>`. Powers the Install button. |
| `GHFS_RATE_LIMITS` | No | `off` turns off the request limits, for example in local testing |
| `GHFS_SNAPSHOT_QUEUE` | No | `on` or `off`: hand daily snapshots to Vercel Queues (default: on when running on Vercel) |
| `GHFS_SYNC_COOLDOWN_SECONDS` | No | Seconds between manual syncs (default 120) |
| `GHFS_MEMORY_STORE` | No | `1` keeps data in memory instead of Postgres (development and tests only) |
| `GHFS_GITHUB_API`, `GHFS_GITHUB_WEB` | No | Point at another GitHub API and web host (used by the tests) |

## Local development

```bash
npm install
npm run dev        # http://localhost:3000
```

To try sign-in without a database, set `GHFS_MEMORY_STORE=1` plus the GitHub App variables.

```bash
npm test                                           # web app, against a fake GitHub
cd cli && python3 -m unittest discover -s tests    # command-line tool
```

[GitHub Actions](../.github/workflows/test.yml) runs both suites on every push to `main` and on every pull request,
on Node 22 and 24 and on Python 3.10 and 3.13.

## Architecture

```
api/        serverless functions (sign-in, lookups, follow actions, daily cron, snapshot queue consumer)
lib/        shared server code (GitHub client, storage, sessions, crypto, limits, sign-in routes, snapshot queue)
public/     the site: pages, scripts, styles, icons, privacy policy and terms
cli/        standalone Python tool
scripts/    local dev server that mimics Vercel
tests/      Node tests against a fake GitHub
```

Signing in stores the account, its encrypted GitHub token (AES-256-GCM) and a first snapshot. Each daily snapshot is
compared with the last one to find follows and unfollows, because GitHub keeps no record of unfollows. Data lives in the
`public` schema:

| Table | Holds |
| --- | --- |
| `ghfs_user` | Account, encrypted tokens, sync status |
| `ghfs_session` | Hashed session ids |
| `ghfs_edge` | Who follows whom now |
| `ghfs_event` | Follows and unfollows found |
| `ghfs_daily` | Follower, following and mutual counts per day |
| `ghfs_action` | Follows and unfollows made from the dashboard, for the limits. Survives account deletion; pruned after two days. |
| `ghfs_deleted` | Numeric ids of accounts that deleted their data or were blocked, with deletion dates and a `blocked` flag |
| `ghfs_rate` | Request counts for rate limits, under hashed keys (no IP addresses) |

## Daily snapshots

There's no server running all the time: Vercel functions only run when a request arrives. Daily snapshots use two Vercel
features together. A [Cron Job](https://vercel.com/docs/cron-jobs) starts the run once a day, and
[Vercel Queues](https://vercel.com/docs/queues) spreads the work across many function calls.

```
Vercel Cron, 02:30 UTC
  -> GET /api/cron/snapshot          publishes one signed job per user to the "ghfs-snapshot" topic
       -> Vercel Queues               delivers each job, in parallel, retrying failures
            -> POST /api/queues/snapshot    takes that one user's snapshot (private: only the queue can call it)
```

1. **The cron job** (`api/cron/snapshot.mjs`) runs at 02:30 UTC (`crons` in `vercel.json`). Vercel calls it with
   `Authorization: Bearer $CRON_SECRET`, and it refuses requests without that header.
2. **It publishes a job for every signed-in user** whose GitHub sign-in still works and who hasn't been snapshotted in
   the last 20 hours, in batches of 100 (`lib/snapshot-queue.mjs`). Each batch becomes visible 5 seconds after the
   previous one, so the work ramps up instead of hitting GitHub and the database all at once. The 20-hour rule also means
   a second cron call on the same day queues nobody twice. Jobs don't use the queue's idempotency keys, because a send
   with a key is billed as two operations.
3. **Vercel Queues calls the consumer** (`api/queues/snapshot.mjs`, registered under `experimentalTriggers` in
   `vercel.json`) once per job, with many running at the same time. Each call refreshes that user's GitHub token if needed,
   fetches their followers and following, and saves the changes (`lib/snapshot.mjs`).
4. **Failures are retried** after 1, 4 and 16 minutes, or right after GitHub's rate limit resets, and dropped after the
   fourth attempt. Errors that retrying can't fix, such as an account that's too large or a token for another account,
   aren't retried. Jobs expire after 6 hours, and anyone missed goes first in the next day's run.

**Safety.** The queue trigger makes the consumer function private: Vercel only lets its queue service call it, and it
can't be reached from the internet. Jobs are also signed with `AUTH_SECRET`, and the consumer ignores anything unsigned,
altered or more than two days old. Delivery is at least once, so a job is skipped when its user was snapshotted any time
from an hour before it was queued (by a duplicate delivery, a second cron call or a manual **Sync**). A snapshot that
runs twice records no extra changes anyway.

**Fallback.** The queue is used when running on Vercel (`VERCEL=1`), or when `GHFS_SNAPSHOT_QUEUE=on`. Elsewhere, with
`GHFS_SNAPSHOT_QUEUE=off`, or for any jobs the queue refuses, the cron job snapshots users itself, one at a time, for up to
about 4 minutes, as it did before Queues. Its log line (`cron snapshot`) reports `mode`, `queued`, `done` and `left`.

**Timing.** On Vercel's Hobby plan, cron jobs run at most once a day and may start at any point within the scheduled
hour, so expect snapshots between 02:30 and about 03:30 UTC. People can also press **Sync** on their dashboard for an
immediate snapshot.

**Function count.** Vercel's Hobby plan allows at most 12 functions per deployment, and each file in `api/` is one.
ghfstats uses 10: the four sign-in routes share `api/auth/[action].mjs` (their handlers are in `lib/auth/`). The cron job
and the queue consumer must stay separate, because a function with a queue trigger is private and Vercel Cron couldn't
reach it.

**Cost.** Each user is one queue message plus one function call a day: about 3 queue operations (send, delivery,
acknowledgement), or roughly 90 a month, against the Hobby plan's 1,000,000 free operations. Vercel Queues is in public beta and is billed per
operation; see [Queues pricing](https://vercel.com/docs/queues/pricing).

## Limits

So one visitor or script can't run up calls for everyone, the server counts requests (`RATE_LIMITS` in
`lib/ratelimit.mjs`). Over a limit, the API answers `429` with `Retry-After`.

| Action | Limit |
| --- | --- |
| Starting or finishing sign-in | 20 per 10 minutes per IP |
| Lookups of other accounts | 600 an hour per account |
| Follower insights | 20 an hour per account |
| Manual sync | 30 an hour per account, plus a two-minute cooldown |

Accounts with more than 10,000 followers or following aren't tracked (`MAX_ACCOUNTS_PER_LIST` in `lib/config.mjs`).

### Deleted and blocked accounts

**Delete my data** removes the account and everything tied to it, but keeps a row in `ghfs_deleted` with the numeric GitHub
id. The follow-limit records in `ghfs_action` also survive, until the daily job prunes them after two days. So deleting
and signing in again can't reset the follow and unfollow limits. The Privacy Policy and Terms describe this.

To block an account, run this in your database with its numeric GitHub id. It deletes the account's data, ends its
sessions, and turns it away at sign-in from then on:

```sql
insert into ghfs_deleted (user_id, blocked) values (12345, true)
on conflict (user_id) do update set blocked = true, last_deleted_at = now();
delete from ghfs_user where id = 12345;
```

To unblock it: `update ghfs_deleted set blocked = false where user_id = 12345;`. You can find a username's id at
`https://api.github.com/users/<username>`.

## Following and unfollowing

GitHub's [Acceptable Use Policies](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies)
ban automated or bulk following, so these limits (`FOLLOW_LIMITS` in `lib/config.mjs`) are enforced on the server:

- Only accounts the person ticks and confirms, at most 10 per batch. Nothing runs on a schedule.
- Following is only offered for people who already follow them.
- Changes go out one at a time: 1.5 seconds apart for unfollows, 3 seconds for follows.
- 100 unfollows an hour (300 a day) and 20 follows an hour (50 a day) per account.

Each person also has to **install the App on their own account** once, because GitHub refuses follows from an App that
isn't installed, even when the permission was approved. A first sign-in goes straight to GitHub's install page. After
that, the dashboard shows an **Install on GitHub** step while it's missing. The install asks for no access to repositories.
