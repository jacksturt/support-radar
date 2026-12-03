---
title: Getting started
summary: Run Sturt's Station locally — the two-minute dashboard-only setup, the full setup with Discord and Claude, and every environment variable with where to get it.
order: 5
---

There are two ways to run Sturt's Station locally. **Dashboard only** needs no accounts or keys: demo data in a local Postgres, the API and the web app. **Full** adds the Discord bot, Claude, and optionally the persona simulator and Linear. Start with dashboard only; add the rest when you need it.

## Prerequisites

| Need | Version | Notes |
|---|---|---|
| Node.js | 22 or newer | `node -v` |
| npm | 10 or newer | Comes with Node. npm 11 may ask you to approve install scripts for esbuild and embedded-postgres: `npm install-scripts approve` |
| Git | any | |
| Docker | **not needed** | `npm run db` downloads and runs a real Postgres through embedded-postgres ([[scripts/dev-db.ts#const pg = new EmbeddedPostgres|dev-db.ts]]) |
| Chrome | any recent | Only for the e2e tests, which drive your installed Chrome |

## Dashboard only (no keys)

```bash
git clone https://github.com/jacksturt/support-radar.git
cd support-radar
npm install
cp .env.example .env        # the defaults are enough for this mode
npm run db                  # terminal 1: Postgres on :5433, leave it running
npm run migrate
npm run seed                # demo data: an outage, a scam, a troll, a spammer, a billing problem
npm run dev -w @radar/api   # terminal 2: API on :8787
npm run dev -w @radar/web   # terminal 3: dashboard on :5173
```

Open http://localhost:5173. Also available: **/docs** (these docs, with code references opening in VS Code or Cursor) and **/checklist** (the QA checklist: every feature with steps to test it; also at /dev/checklist). In this mode nothing talks to Discord or Claude: the feed only changes when you seed again, and reply assist shows an error because there's no API key.

## Full setup

1. Do the dashboard-only steps above.
2. Fill in the **required for the bot** variables below: create the Discord server and bot, and get a Claude API key.
3. Run `npm run setup-server` once to create the channels.
4. Stop the separate API and web processes and run everything together with `npm run dev` (api, bot, simulator, web).

> **Use your own test bot.** Never run the bot locally with the production `DISCORD_TOKEN`. Two processes on one token both receive every message and slash command and race each other, and a crash loop can burn Discord's daily session-start allowance ([Operations](/docs/operations)).

## Environment variables

Everything lives in one `.env` at the repo root; every service loads it ([[packages/shared/src/env.ts#process.loadEnvFile|env.ts]]). Variables already set in your shell win over `.env`, even when they're empty. On Railway there's no `.env`: each service gets its own variables ([[.railway/railway.ts#export default defineRailway|railway.ts]]).

| Variable | Used by | Required? | What it is | Where to get it |
|---|---|---|---|---|
| `DATABASE_URL` | all | **yes** | Postgres connection string | Locally: keep the `.env.example` value (the embedded Postgres from `npm run db`). On Railway: a reference to the Postgres service. |
| `ADMIN_TOKEN` | api | **yes** | Shared secret that unlocks moderator actions: for local dev, scripts and previews | Make one up: `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`. Paste it under "Use the admin token instead" in the Admin drawer. |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | api | for Sign in with Discord | The bot application's OAuth2 credentials | [Discord: sign-in](#discord-sign-in) |
| `SESSION_SECRET` | api | for Sign in with Discord | Signs moderator sessions; changing it signs everyone out | Make one up like `ADMIN_TOKEN`. |
| `PUBLIC_API_URL` | api | no (the request's origin) | The API's public URL, for the OAuth callback | Railway sets it from the API's domain. |
| `LIVE_INTEGRATIONS` | bot, simulator, api | no | `on`/`off`: whether to log in to Discord and sync Linear. Default: on locally and in production, off in PR environments | Leave unset. |
| `PORT` | api | no (8787) | API port | Leave as is locally. Railway sets it. |
| `CORS_ORIGINS` | api | no (`http://localhost:5173`) | Comma-separated web origins allowed to call the API | The dashboard's URL. |
| `VITE_API_URL` | web (build time) | no (`http://localhost:8787`) | Where the dashboard finds the API | The API's URL. Baked in when the web app is built. |
| `DISCORD_TOKEN` | bot | **yes, for the bot** | The main bot's login token | [Discord: main bot](#discord-main-bot) |
| `GUILD_ID` | bot, simulator, api | **yes, for the bot** | The Discord server's id | [Discord: server id](#discord-server-id) |
| `ANTHROPIC_API_KEY` | bot, api, simulator | recommended | Claude API key for triage, answer checking, reply assist and persona lines | [Claude API key](#claude-api-key). Without it the bot falls back to rule-based labels only and reply assist is unavailable. |
| `DAILY_LLM_BUDGET_USD` | bot, api, simulator | no (1.00) | Hard daily cap on Claude spend; after it, everything falls back to non-AI behavior | Pick a number. Classification costs about $0.0003 per message. |
| `WATCH_CHANNEL_IDS` | bot | no (all) | Comma-separated channel ids to watch; empty means every text channel the bot can read | `npm run setup-server` prints them. |
| `ENGINEER_ROLE_ID` | bot | no | Role mentioned in each `/engineer` thread, which adds its members to it | [Discord: engineer role](#discord-engineer-role) |
| `PERSONA_TOKENS` | simulator | no | JSON map of persona → bot token for the simulator | [Discord: persona bots](#discord-persona-bots) |
| `LINEAR_API_KEY` | api | no | Turns on Linear sync for urgent/high tickets | [Linear](#linear). Leave empty locally unless you want real issues created from local tickets. |
| `LINEAR_TEAM_KEY` | api | with Linear | Team identifier, e.g. `RAI` | [Linear](#linear) |
| `LINEAR_WEBHOOK_SECRET` | api | for two-way Linear sync | Signing secret for `/webhooks/linear` | [Linear](#linear) |
| `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` | api | for Connect Linear | OAuth application, so issues a moderator creates are assigned to them | [Linear](#linear) |
| `VITE_DEV_TOOLS` | web (build time) | no | `true` enables /dev/checklist in a production build (it's always on in `vite dev`) | Set on Railway's web service. |
| `ANALYZER_CONCURRENCY` | bot | no (3) | Messages analyzed at once | Raise only if you raise the Claude rate limits. |
| `PG_POOL_MAX` | all | no | Postgres pool size per process | Rarely needed. |
| `RAILWAY_GIT_COMMIT_SHA` | web (build time) | set by Railway | Commit the docs' code references link to on GitHub | Automatic on Railway; locally `git rev-parse HEAD` is used. |

## Getting each value

### Discord: main bot

1. Go to [discord.com/developers/applications](https://discord.com/developers/applications) → **New Application** → name it (e.g. "Sturt's Station").
2. **Bot** page → **Reset Token** → copy the long string into `DISCORD_TOKEN`. Discord shows it once; if you lose it, reset again (the old one stops working). This token is the bot's password: keep it out of chat and git.
3. Same page, *Privileged Gateway Intents*: turn on **Server Members Intent** and **Message Content Intent**, then **Save Changes**. Without Message Content the bot receives messages with empty text; without the intents it can't log in at all.
4. **General Information** page → copy the **Application ID** (a number, about 18–19 digits). It only goes in the invite URL below, not in `.env`.
5. Invite the bot to your server by opening this URL with your Application ID, picking the server and authorizing:

```text
https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=1494917139476
```

That permission number grants View Channels, Send Messages, Read Message History, Embed Links, Manage Channels, Manage Roles, Create Public Threads, Create Private Threads, Send Messages in Threads, Manage Threads, Timeout Members and Ban Members: everything the bot uses (channel setup, ticket threads, `/engineer` private threads and the staff-only channel, embeds, timeouts, bans, the Helper role). The `applications.commands` scope registers `/engineer`. The deployed demo bot runs with Administrator, so treat this least-privilege set as the intended one rather than a long-tested one.

6. Server Settings → **Roles**: drag the bot's role above the roles of members it should be able to time out. Discord only lets a bot time out members whose highest role is below its own.

**Public Key** and **Client Secret** on the portal aren't used anywhere.

### Discord: server id

In Discord: **+** → **Create My Own** → **For me and my friends**. Then open the server in a browser at discord.com/app and click any channel: the address is `discord.com/channels/<GUILD_ID>/<CHANNEL_ID>`, and the first number is `GUILD_ID`. (Or enable Developer Mode: User Settings → search "developer" → toggle, then right-click the server → **Copy Server ID**.)

Then run `npm run setup-server` once: it creates the Info, Support and Community channels and posts the rules ([[apps/bot/src/setup-server.ts#const LAYOUT|setup-server.ts]]). It's safe to run again.

### Discord: engineer role

Optional. Server Settings → **Roles** → create a role (e.g. "Railway Team") → with Developer Mode on, right-click the role → **Copy Role ID** → `ENGINEER_ROLE_ID`. Its members are added to each `/engineer` private thread when the bot mentions the role, as long as they can see the channel it was run from.

### Discord: sign-in

Optional; without it the dashboard offers only the admin token. In the [developer portal](https://discord.com/developers/applications), open the main bot's application → **OAuth2**:

1. **Client ID** → `DISCORD_CLIENT_ID`. **Reset Secret** → copy it → `DISCORD_CLIENT_SECRET` (it's shown once).
2. **Redirects** → **Add Redirect**: `<PUBLIC_API_URL>/api/auth/discord/callback`, e.g. `https://api-production-ea6c4345.up.railway.app/api/auth/discord/callback`, and `http://localhost:8787/api/auth/discord/callback` for local dev. Save.
3. Make up a `SESSION_SECRET`.

Anyone who owns the server or has Administrator, Manage Server or Timeout Members there can then sign in. Set the three secrets on Railway through stdin like the others ([Operations](/docs/operations#3-configuration)).

### Discord: persona bots

Optional, for the simulator. Repeat steps 1–3 of the main bot once per persona, with **no** privileged intents (they only post). The demo server's names: Founder Fred (`founder`), newton-a-newcomer (`newcomer`), powder-a-poweruser (`poweruser`), fiona-a-feature-fan (`featurefan`), scallywag-a-scammer (`scammer`), sparticus-a-spammer (`spammer`), trinny-a-troll (`troll`); who each one is lives in [[packages/shared/src/personas.ts#export const PERSONAS|personas.ts]]. Invite each with View Channels, Send Messages and Read Message History only:

```text
https://discord.com/oauth2/authorize?client_id=<PERSONA_APPLICATION_ID>&scope=bot&permissions=68608
```

Then put the tokens in `.env` as one line of JSON; leave any you skip as `""` and their scenario steps are skipped:

```text
PERSONA_TOKENS={"founder":"<token>","newcomer":"<token>","poweruser":"<token>","featurefan":"<token>","scammer":"<token>","spammer":"<token>","troll":"<token>"}
```

### Claude API key

Sign in to the Claude Console at [console.anthropic.com](https://console.anthropic.com) → **API keys** → **Create key** → copy it into `ANTHROPIC_API_KEY`. The account needs credits; with the default `DAILY_LLM_BUDGET_USD=1.00` a normal day of traffic costs cents. Models used: Haiku for classification and persona lines, Sonnet for answer checking and reply assist ([[packages/shared/src/llm.ts#export const MODELS|MODELS]]).

### Linear

Optional. Needs a Linear workspace admin.

1. **`LINEAR_API_KEY`**: Linear → Settings → Account → **Security & access** → *Personal API keys* → **New API key**. Give it read plus create issues and comments for the support team. Starts with `lin_api_`.
2. **`LINEAR_TEAM_KEY`**: Settings → **Teams** → your team → its **Identifier** (the prefix on issue ids: `RAI-12` means `RAI`).
3. **`LINEAR_WEBHOOK_SECRET`** (for Linear → dashboard sync): Settings → **API** → **Webhooks** → **New webhook**. URL: `https://<your api domain>/webhooks/linear`; resource types **Issues** (and Comments); your team. Save and copy the signing secret. Locally, Linear can't reach `localhost`, so this only matters on a deployed API.

4. **`LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET`** (optional, for Connect Linear: dashboard-created issues assigned to the moderator): Settings → **API** → **OAuth applications** → **New** (or https://linear.app/settings/api/applications/new). Callback URL: `<PUBLIC_API_URL>/api/auth/linear/callback`, e.g. `https://api-production-ea6c4345.up.railway.app/api/auth/linear/callback` (and `http://localhost:8787/api/auth/linear/callback` for local dev). Copy the client ID and secret. Needs Sign in with Discord too, since the link is stored against your Discord account.

How the sync behaves is in [Linear sync](/docs/linear).

## Running

| Command | Starts |
|---|---|
| `npm run db` | Embedded Postgres on :5433 (data in `.pgdata/`) |
| `npm run migrate` | Applies schema migrations |
| `npm run seed` | Demo data (safe to repeat) |
| `npm run dev` | api :8787, web :5173, bot, simulator together |
| `npm run dev -w @radar/<api\|web\|bot\|simulator>` | One service |
| `npm run setup-server` | Creates the demo Discord channels (once) |
| `npm run test:e2e` | Playwright suite (needs `npm run db`) |
| `npm run eval` | Classifier and answer-checker eval (needs `ANTHROPIC_API_KEY`, ~$0.03) |

## Next

- [Architecture overview](/docs/overview): how the pieces fit.
- [Operations](/docs/operations): deploying to Railway and the runbook.
- [Contributing](/docs/contributing): the edit → verify loop, tests and writing these docs.
