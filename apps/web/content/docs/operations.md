---
title: Operations
summary: Running Sturt's Station on Railway — the infrastructure-as-code definition, deploy gates, secrets, configuration per service, and the runbook for the failure modes seen so far.
order: 80
---

## Design summary

The whole deployment is code in [[.railway/railway.ts#export default defineRailway|.railway/railway.ts]], using Railway's Infrastructure as Code (the older `railway.json` config-as-code is deprecated). It declares one Postgres and four services built from this repo with Railpack. Every push to `main` deploys, **watch patterns** limit rebuilds to the services whose code changed, the API's **pre-deploy migration** gates every release, and secrets live only in Railway, kept across applies with `preserve()`.

## 1. Services

| Service | Start | Gates and policy |
|---|---|---|
| Postgres | Railway template | – |
| `api` | `npm run start -w @radar/api` | Pre-deploy `npm run migrate && npm run seed:preview` ([[.railway/railway.ts#preDeployCommand:|preDeployCommand]]; the seed only runs in an empty preview database); healthcheck `/healthz` (runs `select 1`); restart on failure ×10 |
| `bot` | `npm run start -w @radar/bot` | **Exactly 1 replica**; restart on failure ×10 |
| `simulator` | `npm run start -w @radar/simulator` | 1 replica; restart on failure ×10 |
| `web` | `npm run start -w @radar/web` (`serve -s dist`) | Built with `npm run build -w @radar/web`; `VITE_API_URL` is inlined at build time |

The repo root is every service's build context because npm workspaces need the root lockfile.

## 2. Deploying

- **CI first.** Railway waits for the commit's GitHub checks before building, so a deploy starts about 3 minutes after the push. See [CI](#ci).
- **Push to `main`.** Railway builds whichever services match their [[.railway/railway.ts#const watch = |watch patterns]]: the service's own folder plus `packages/shared/**`, `package.json` and `package-lock.json`. A CSS change rebuilds only `web`; a schema change rebuilds everything; a lockfile change rebuilds everything (and restarts the bot, spending one Discord session start).
- **Migrations gate the release.** If `npm run migrate` fails, the new API version never starts and the old one keeps serving. Migrations are additive by convention so the old bot keeps working while the API rolls.
- **The bot waits for migrations.** Only the api's pre-deploy migrates, and Railway may start the new bot first. A bot on new code against the old schema would fail every insert and claim and lose live messages, so at boot, before it logs in to Discord or claims anything, it waits until the database has the newest migration in the code ([[packages/shared/src/schema-ready.ts#export async function waitForMigrations|waitForMigrations()]]: it compares drizzle's `__drizzle_migrations` with the journal every 5 seconds and logs "[bot] waiting for migration …"). It only reads, so it can't race the api's migrator. The old bot has already stopped by then, so messages posted during the wait come in through the boot backfill (the last 50 per channel). If the migration still isn't there after 10 minutes the bot exits and Railway restarts it (×10). No Discord login has happened yet, so no session start is spent. **Change when:** a deploy loses messages to a wait longer than the backfill covers (raise `BACKFILL_LIMIT`), or the bot gets a healthcheck (then the old bot keeps running until the new one is ready, and the wait could move into the healthcheck).
- **Config changes.** Edit `railway.ts`, then `railway config plan` (preview the diff) and `railway config apply --yes`. On Windows the IaC SDK checks the CLI version by running `$_`, which the npm shim breaks ("requires Railway CLI 5.42.1 or newer" even on a newer CLI). Point it at the real binary first, in PowerShell: `$env:_ = (Get-ChildItem "$env:APPDATA\npm\node_modules\@railway\cli" -Recurse -Filter railway.exe)[0].FullName`.
- **Pull requests get a PR environment.** Enabled in the Railway dashboard: Project Settings → Environments → PR Environments. Opening a PR creates an environment copied from production (its own Postgres, services and generated domains); merging or closing deletes it. The bot and simulator log "[idle] … stays offline" there, Linear logs "off in the … environment", and the API seeds the demo data. Sign in with the admin token. Railway comments the preview URLs on the PR.

### CI

Every pull request into `main`, and every push to it, runs [[.github/workflows/ci.yml|.github/workflows/ci.yml]] on GitHub Actions: `typecheck`, and `e2e`, which is the whole Playwright suite split across 3 runners (`--shard=1/3` to `3/3`, each with its own Postgres). The required check named `e2e` is a small job that passes only when every shard did, so changing the shard count never touches branch protection. The suite runs exactly as it does locally, except that a Postgres 17 service container replaces `npm run db`. It uses the same port (5433) and the same credentials, so the test code has no CI-only paths. A failed run uploads the HTML report and traces as the `playwright-report` artifact.

| Gate | Where | What it stops |
|---|---|---|
| **Wait for CI** | Railway, on every service ([[.railway/railway.ts#checkSuites|checkSuites]]) | Deploying a `main` commit before its checks pass. If they fail, the deploy is skipped and production keeps the last good version |
| **Required checks** | GitHub branch protection on `main` | Merging a PR until `typecheck` and `e2e` pass. Changes to `main` go through a PR; force pushes and deleting `main` are blocked |

Repo admins can bypass branch protection and push to `main` directly, so an emergency fix doesn't wait on a PR. Railway's gate still applies to those pushes, so the fix deploys only once CI is green on that commit. No approving review is required: there's one contributor, and GitHub doesn't let you approve your own PR.

Branch protection matches checks by job name. Renaming `typecheck` or `e2e` in the workflow leaves the protection waiting for a check that never arrives, and every PR is stuck. Update it in the same change: Settings → Branches → `main`, or `gh api repos/jacksturt/support-radar/branches/main/protection`.

Railway doesn't run test jobs. It builds and runs services, and its GitHub integration reads commit check results, which is how Wait for CI works. That's why the tests themselves run on GitHub Actions. A test job built as a Railway service could fail its own deploy, but GitHub would have no check to block a merge with.

## 3. Configuration

| Variable | Services | Source |
|---|---|---|
| `DATABASE_URL` | all | Reference to `Postgres.DATABASE_URL` |
| `ANTHROPIC_API_KEY` | api, bot, simulator | Secret (`preserve()`) |
| `DAILY_LLM_BUDGET_USD` | api, bot, simulator | `1.00` in IaC |
| `DISCORD_TOKEN` | bot | Secret |
| `GUILD_ID` | bot, simulator, api | Secret |
| `PERSONA_TOKENS` | simulator | Secret (JSON) |
| `ADMIN_TOKEN` | api | Secret (break-glass; moderators sign in with Discord) |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `SESSION_SECRET` | api | Secrets: Sign in with Discord |
| `PUBLIC_API_URL` | api | `https://${{api.RAILWAY_PUBLIC_DOMAIN}}` (the OAuth callback) |
| `LIVE_INTEGRATIONS` | bot, simulator, api | Unset: on in production, off in PR environments. `on`/`off` overrides. |
| `CORS_ORIGINS` | api | `https://${{web.RAILWAY_PUBLIC_DOMAIN}}` |
| `LINEAR_API_KEY`, `LINEAR_TEAM_KEY`, `LINEAR_WEBHOOK_SECRET` | api | Secrets |
| `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` | api | Secrets: Connect Linear |
| `VITE_API_URL` | web | `https://${{api.RAILWAY_PUBLIC_DOMAIN}}` |
| `ENGINEER_ROLE_ID`, `WATCH_CHANNEL_IDS` | bot | Optional |

Secrets are set straight from a local `.env` through stdin, so they never touch git or a shell history:

```bash
printf %s "$VALUE" | railway variable set --service api --stdin LINEAR_API_KEY
```

Generated `*.up.railway.app` domains can't be declared in IaC; they were created once with `railway domain --service <name> --port 8080`.

## 4. Runbook

| Symptom | Likely cause | What to do |
|---|---|---|
| Bot logs "disallowed intents" | Message Content or Server Members intent off on the **main bot's** application | Developer portal → the bot → Bot → enable both → Save. The bot retries by itself. |
| Bot logs "Not enough sessions remaining" | A crash loop spent the ~1,000 daily session starts | Fix the crash; the bot waits until Discord's reported reset time ([[apps/bot/src/index.ts#Not enough sessions remaining|backoff]]). Don't redeploy repeatedly. |
| Timeout fails with "Missing Permissions" in Audit | The bot's role is below the target's role | Server Settings → Roles: drag the bot's role above the personas. |
| Dashboard live dot stays grey | SSE blocked or API down | `GET /healthz`; check `CORS_ORIGINS` matches the web domain. |
| Messages stream but never get labels | Analyzer failing or budget spent | Bot logs `[analyzer]`; header shows AI spend vs budget. |
| No Linear issues | Integration off or ticket below high | API logs `[linear] disabled` or `[linear] … failed`; check `linear_error` on the ticket. |
| `/engineer`, `/ticket` or `/e-ticket` missing in Discord | Command registration failed | Bot logs "registering slash commands failed": the invite needs the `applications.commands` scope. |
| `/e-ticket` says "run it in an /engineer thread" | The thread isn't in `engineer_threads` (opened before 2026-12-01, or the insert failed: see "[engineer] could not record thread" in bot logs) | Open a new `/engineer` thread, or file it with `/ticket`. |

### Access

- **Logs:** `railway logs --service <name>`
- **Status:** `railway service list`; deployments with `railway deployment list --service <name>`
- **Shell:** `railway ssh` (needs an SSH key registered from that machine with `railway ssh keys add`). npm isn't on the shell's PATH: `export PATH=/mise/installs/node/22.23.5/bin:$PATH`.

## When to change this

- **Environments:** a test Discord server for previews when bot changes break production after review; staging once real users depend on uptime. [More](/docs/decisions#environments)
- **Database:** PgBouncer for queries (direct connections kept for `LISTEN`) when connections near `max_connections`, about 7 API replicas at today's pool sizes. [More](/docs/decisions#the-database)
- **Outbox retention:** a daily job once `events` reaches millions of rows. [More](/docs/decisions#replay-and-the-outbox)

## Known limits

- **No staging environment.** `main` is production. PR environments preview the dashboard and API, but with seeded data and no bot.
- **The outbox has no retention job** and grows without bound.
- **The bot can't be hot-standby'd**; a deploy briefly drops the gateway session and backfill covers the gap.
