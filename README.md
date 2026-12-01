<p align="center">
  <a href="https://ghfstats.vercel.app"><img src="public/social-card.png" alt="ghfstats: followers, mutuals and unfollowers" width="720"></a>
</p>

<p align="center">
  <strong>Find out who unfollowed you on GitHub.</strong><br>
  Followers, mutuals, who doesn't follow back, and a daily history of every change.
</p>

<p align="center">
  <a href="https://ghfstats.vercel.app"><img src="https://img.shields.io/badge/live-ghfstats.vercel.app-2ea043?style=flat-square" alt="Live site"></a>
  <a href="https://github.com/nandhu-44/ghfstats/actions/workflows/test.yml"><img src="https://img.shields.io/github/actions/workflow/status/nandhu-44/ghfstats/test.yml?branch=main&style=flat-square&label=tests" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/nandhu-44/ghfstats?style=flat-square&color=0969da" alt="MIT license"></a>
  <a href="https://github.com/nandhu-44/ghfstats/stargazers"><img src="https://img.shields.io/github/stars/nandhu-44/ghfstats?style=flat-square&color=0969da" alt="GitHub stars"></a>
  <a href="https://github.com/nandhu-44/ghfstats/commits/main"><img src="https://img.shields.io/github/last-commit/nandhu-44/ghfstats?style=flat-square&color=0969da" alt="Last commit"></a>
  <br>
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A520-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 20 or later">
  <img src="https://img.shields.io/badge/Python-3-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3">
  <img src="https://img.shields.io/badge/Postgres-Neon-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="Postgres on Neon">
  <img src="https://img.shields.io/badge/hosted%20on-Vercel-000000?style=flat-square&logo=vercel&logoColor=white" alt="Hosted on Vercel">
</p>

<p align="center">
  <a href="https://ghfstats.vercel.app"><strong>Open ghfstats</strong></a>
  &nbsp;·&nbsp; <a href="https://ghfstats.vercel.app/privacy">Privacy</a>
  &nbsp;·&nbsp; <a href="https://ghfstats.vercel.app/terms">Terms</a>
  &nbsp;·&nbsp; <a href="docs/self-hosting.md">Self-hosting</a>
</p>

---

GitHub tells you when someone follows you, but never when they leave. ghfstats keeps an eye on your followers so you
don't have to: it takes a snapshot every day, notices who came and went, and shows the whole picture on one page.

## What you get

**Take a quick look at any account.** No sign-in needed: type a username and see their follower and following counts
and a few accounts from each list.

**Sign in with GitHub for the full picture:**

| | |
| --- | --- |
| **Unfollowers** | Who stopped following you, and roughly when |
| **Not following back** | People you follow who don't follow you, and followers you haven't followed back |
| **Mutuals** | People who follow you and whom you follow back, with account type (user, organization or bot) |
| **Daily snapshots** | Taken for you automatically, so changes are caught even when you don't visit |
| **History and graphs** | Every follow and unfollow, both ways, plus a follower graph over time, on any device |
| **Follower insights** | Your most-followed followers, likely follow-for-follow accounts, new accounts and combined reach |
| **Clean up in batches** | Unfollow or follow back up to 10 people at a time, picked by you |
| **Any account, in full** | Full lists for any public username, using your own GitHub rate limit |

## How it works

1. **Continue with GitHub.** ghfstats signs you in through a GitHub App and takes a first snapshot of your followers
   and following.
2. **It checks in every day.** A daily job takes a new snapshot and compares it with the last one. GitHub keeps no record
   of unfollows, so this is the only way to catch them.
3. **Open your dashboard.** See who followed and unfollowed you, who doesn't follow back, and how your numbers have moved.

## Your data stays yours

- Only your own account is tracked. Usernames you look up are never stored.
- Your GitHub token is encrypted, and ghfstats asks for no access to your repositories or email.
- No ads, no analytics, no tracking scripts, and nothing is sold or shared.
- **Delete my data** on the dashboard erases your data and revokes access in one click. Only your numeric GitHub id is kept,
  so limits can't be reset by deleting and signing in again.

Read the [Privacy Policy](https://ghfstats.vercel.app/privacy) for exactly what's stored and for how long.

## Plays by GitHub's rules

GitHub [bans automated and bulk following](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies),
so ghfstats never follows or unfollows anyone on its own. You pick each account and confirm. Changes go out one at a time,
following is only offered for people who already follow you, and every account has hourly and daily caps to keep it safe.

## Prefer the terminal?

[`cli/ghfstats.py`](cli/ghfstats.py) does the same from the command line. It needs only Python 3 and the standard library,
and keeps its snapshots on your machine.

```bash
python3 cli/ghfstats.py octocat --html report.html
```

Set `GITHUB_TOKEN` for a higher rate limit, or run it daily in GitHub Actions with
[`cli/snapshot-workflow.example.yml`](cli/snapshot-workflow.example.yml).

## FAQ

<details>
<summary><strong>Is it free?</strong></summary>
<br>
Yes, and open source under the MIT license.
</details>

<details>
<summary><strong>Will people know I'm using it?</strong></summary>
<br>
No. ghfstats only reads public follower lists. Nothing changes on your account unless you pick people to follow or
unfollow, and GitHub doesn't notify anyone you unfollow.
</details>

<details>
<summary><strong>Why does it need permission to manage followers?</strong></summary>
<br>
Only so you can unfollow or follow back from the dashboard. It's used when you pick accounts and confirm, never otherwise.
</details>

<details>
<summary><strong>How accurate are the unfollow dates?</strong></summary>
<br>
They're as accurate as the snapshots: within a day for automatic snapshots, or closer if you press Sync. Someone who
follows and unfollows between two snapshots won't show up.
</details>

<details>
<summary><strong>Can I run my own copy?</strong></summary>
<br>
Yes. Follow the <a href="docs/self-hosting.md">self-hosting guide</a> to deploy it on Vercel with your own GitHub App and database.
</details>

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/nandhu-44/ghfstats/issues). For code changes, the
[self-hosting guide](docs/self-hosting.md) covers local setup, the architecture and the tests.

## Support

If ghfstats saved you some scrolling, you can [sponsor me on GitHub](https://github.com/sponsors/nandhu-44)
or [buy me a chai](https://buymeachai.in/nandhu).

## License

[MIT](LICENSE) © 2026 Nandhu Krishnan A
