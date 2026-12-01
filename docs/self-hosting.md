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

The daily snapshot job runs at 02:30 UTC. See [Daily snapshots](#daily-snapshots).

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
api/        serverless functions (sign-in, snapshots, lookups, follow actions, daily cron)
lib/        shared server code (GitHub client, storage, sessions, crypto, limits)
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

There's no server running all the time. Vercel functions only run when a request arrives, so the daily job is a
[Vercel Cron Job](https://vercel.com/docs/cron-jobs): Vercel itself sends the request on a schedule.

1. **The schedule** is in `vercel.json`: `"crons": [{ "path": "/api/cron/snapshot", "schedule": "30 2 * * *" }]`, which is
   02:30 UTC every day. Vercel only runs cron jobs on the production deployment.
2. **Vercel calls** `GET /api/cron/snapshot` with `Authorization: Bearer $CRON_SECRET`. The function (`api/cron/snapshot.mjs`)
   refuses any request without that header, so nobody else can trigger it.
3. **The function loads up to 500 users**, the ones snapshotted longest ago first, and skips anyone whose GitHub sign-in
   needs renewing.
4. **For each user, one at a time,** it refreshes their GitHub token if it's about to expire, fetches their followers and
   following with their own token, compares them with the stored lists, and saves the changes and the day's counts in one
   transaction (`lib/snapshot.mjs`).
5. **It stops after about 4 minutes.** The function may run for 5 (`maxDuration: 300` in `vercel.json`), and stopping early
   leaves time to finish cleanly. Anyone not reached this time has the oldest snapshot, so they go first tomorrow.

On Vercel's Hobby plan, cron jobs can run at most once a day and may start at any point within the scheduled hour, so
expect snapshots between 02:30 and 03:29 UTC. People can also press **Sync** on their dashboard for an immediate snapshot.

**Scaling.** Users are processed one after another inside a single function, so the number snapshotted per day is capped
by the 4-minute budget: a few hundred small accounts, fewer if accounts are large, since each 100 followers is one more
GitHub request. If ghfstats outgrows that, the next step is to have the cron job only queue work and fan the snapshots out
across many function calls, for example with Vercel Queues.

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
