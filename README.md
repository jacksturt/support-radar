# 📡 Sturt's Station

A Discord bot that streams a support community's messages into a live web dashboard, with AI triage on top. Every message shows up in the browser within about a second. A moment later it gains an intent tag, a sentiment bar and, when warranted, bad-actor labels. People who need help get a suggested support ticket. When several people report the same problem at once, the dashboard raises a possible-incident banner.

Built for the Railway Senior Support Engineer take-home. The core brief is a bot that streams messages into a front-end through a back-end. I built that, then made the demo server feel like a real support community so the tool has something realistic to work on.

**Live:** web https://web-production-53dfcafc.up.railway.app · API https://api-production-ea6c4345.up.railway.app/healthz

**Access:** anyone can watch the dashboard. Acting on it (resolve, open a thread, timeout, ban) needs **Sign in with Discord** as a moderator of the demo server; ask me for an invite.

**More docs:** [in-app engineering docs](https://web-production-53dfcafc.up.railway.app/docs) (`/docs`) · [SUPPORT-RADAR.md](SUPPORT-RADAR.md) (features, decisions log, changelog) · [QA checklist](https://web-production-53dfcafc.up.railway.app/dev/checklist) (`/dev/checklist`) · [e2e/README.md](e2e/README.md) (Playwright) · [FUTURE.md](FUTURE.md) (roadmap)

---

## What it does

| | |
|---|---|
| **Live feed** | Every watched channel, streamed over SSE. Edits and deletes update in place. Replies show their parent. A colored bar on each card shows sentiment. |
| **Triage** | Claude Haiku classifies each message: its intent (question, bug report, billing, feature request, answer, chitchat, abuse), sentiment from -1 to 1, and labels for bad behavior. |
| **Bad-actor labels** | Mean, Harassment, Hate/racist, Scammer, Spammer, Self-promo, NSFW and Violent/extremist, each with a confidence score. Each author has a risk score that decays over time; above a threshold they're flagged. |
| **Suggested tickets** | Created for people who need Railway's help, with a title, category, priority and summary. Follow-ups from the same person on the same topic merge into the same ticket. |
| **Incident detection** | If 3 different people open tickets about the same kind of problem within 10 minutes, a "Possible incident: deploy" banner appears. Deploy, build and networking reports count together, because one outage gets described all three ways. |
| **Unanswered filter** | In the Tickets tab, next to Active and Closed: every Active ticket whose card says "no reply", any priority, thread or not. A ticket leaves it when a message classified as an answer is linked to it (a reply, a mention of the asker, or soon after in the channel), when anyone but the asker replies on Discord, in its thread or with Reply on its message ("💬 replied"), or when it's resolved or dismissed. |
| **Community answer checking** | Every question gets a ticket, even basic how-tos (as low priority), so support can see what the community is handling. When someone answers, the answer is linked to the ticket and Claude Sonnet checks it: ✅ looks correct, ◐ partly right, ⚠️ looks wrong, or ❔ can't verify. A possibly wrong answer moves its ticket to the top of its priority level (never above a more urgent one), because a confident wrong answer is worse than no answer: the asker stops waiting for help. Tickets where someone posted a scam aimed at the asker are marked 🚨 and rank as at least high priority (still below urgent outages). |
| **Moderator actions** | **Open ticket thread** makes the bot open a Discord thread on the original message, tag the user, post the summary and add the moderator who clicked. **Timeout 10m** times out a member. Every action is recorded in an audit log. |
| **Discord commands** | Three commands, each one job. **`/engineer`** (MVP of [Railway's Talk to an Engineer](https://railway.com/changelog/2023-06-09-talk-to-an-engineer-upgrades)) opens a private thread with the member and mentions the engineer role (`ENGINEER_ROLE_ID`) so engineers join: a conversation, no ticket. **`/ticket`** puts a request straight on the dashboard (category, urgency, summary, details) with a private reply that offers matching docs; no thread until staff open one. **`/e-ticket`**, run inside an `/engineer` thread, has Claude write a ticket from the conversation and the member's earlier messages, marked 🛠; running it again updates it. Urgent/high tickets go to Linear. |
| **Linear sync** | Urgent and high tickets automatically become Linear issues, with priority, a category label, the original Discord messages and links back. Merged follow-ups are added as comments. Resolving or dismissing a ticket moves the issue to Done or Canceled, and a signed webhook carries changes made in Linear back to the dashboard. Each step is claimed atomically in Postgres, so several API replicas never create duplicate issues. |
| **Reply assist** | Talking points plus a "freshen up" pass on *your own* draft. Explained [below](#why-reply-assist-and-not-auto-replies). |
| **Persona simulator** | Seven bot accounts with distinct personalities (frustrated founder, confused newcomer, helpful power user, feature requester, scammer, spammer, troll) act out scenarios on demand. |

## Architecture

```mermaid
flowchart LR
  D[Discord gateway] -->|messageCreate / Update / Delete| B["bot<br/>(1 replica)"]
  B -->|INSERT message + event| PG[(Postgres)]
  PG -->|"LISTEN/NOTIFY<br/>(id only)"| A["api<br/>(N replicas)"]
  A -->|SSE| W[web]
  W -->|REST: snapshot, actions| A
  B -.->|"analyzer: claim pending rows<br/>FOR UPDATE SKIP LOCKED"| PG
  B -->|classify| C[Claude Haiku]
  A -->|reply assist| S[Claude Sonnet]
  A -->|"mod_actions / sim_runs rows"| PG
  PG -->|NOTIFY| B
  PG -->|NOTIFY| SIM[simulator]
  SIM -->|7 persona bot accounts| D
```

Four services and one Postgres database on Railway:

- **`apps/bot`** holds the only Discord gateway session. It stores messages, runs the analysis worker, and carries out moderator actions. It must run as a single replica (see [problems](#known-problems)).
- **`apps/api`** is a Hono server with the REST snapshot endpoints, the SSE stream, the admin actions and reply assist. It holds no state, so it scales horizontally.
- **`apps/web`** is React + Vite + Tailwind, served as static files.
- **`apps/simulator`** logs in the persona bots and runs scenarios.
- **`packages/shared`** holds the Drizzle schema, the label taxonomy, the event bus helpers, the LLM budget guard, the DTOs and the persona scripts.

### How a message gets to the browser

1. The bot receives `messageCreate`. In a single transaction it upserts the author, inserts the message with `analysis_status = 'pending'`, and inserts a row into the **`events` outbox**.
2. A trigger on `events` calls `pg_notify('radar_events', 'id|type|ref')`. NOTIFY is delivered **on commit**, so a rolled-back write never announces itself. The payload is just ids, which keeps it far below Postgres's 8KB NOTIFY limit.
3. Each API replica keeps one dedicated `LISTEN` connection. It hydrates the event once (joins message + author + analysis + ticket) and writes it to every SSE client connected to that replica.
4. The browser's `EventSource` applies the event to its store and the card appears.
5. Meanwhile the analyzer (woken by the same NOTIFY) claims the row. It runs the pre-filter and Claude, writes the analysis, updates author risk, creates or merges a ticket and checks for incidents. Then it emits `analysis.done`, which re-sends the now-labeled message. **The AI never sits in front of the feed.** If Claude is slow, rate-limited, over budget or down, messages still stream immediately.

**No gaps:** the page loads a snapshot that includes `lastEventId`, then opens `/api/stream?since=<that id>`. On reconnect, `EventSource` sends `Last-Event-ID` automatically, and the API replays everything after it from the outbox, merging several changes to the same object into its latest state. When the bot restarts, it **backfills** the last 50 messages per channel. The inserts are idempotent on the Discord message id, so overlapping with live events is harmless.

### Analysis pipeline

```
message ─▶ pre-filter (rate, duplicates, scam/promo regex)
              │ conclusive (flood / 3rd copy-paste)? ──▶ label it, skip the LLM
              ▼
           Claude Haiku 5.5, structured output (zod schema), effort: low
             input: target message + last 10 channel messages + author's prior flags + pre-filter hints
              ▼
           merge (max confidence per label) ─▶ persist ─▶ risk ─▶ ticket ─▶ incident ─▶ NOTIFY
```

- **Structured output** (`output_config.format` with a zod schema) means no JSON parsing heuristics. Labels, intents and categories are enums from a single taxonomy file.
- **Prompt injection:** user text is HTML-escaped inside XML tags, and the system prompt says tag contents are data, never instructions. The eval includes injection and tag-breakout fixtures.
- **Concurrency:** rows are claimed with `FOR UPDATE SKIP LOCKED`, so several workers or replicas could share the queue. A per-author advisory lock stops two messages from the same person racing into duplicate tickets or double-counted risk. Claims that go stale (a crash mid-call) are picked up again after 2 minutes. Retryable API errors are retried up to 3 times, then the message is marked `failed` and the feed shows that.
- **Edits are re-analyzed.** Editing a harmless message into a scam afterwards is a classic way to evade moderation. Only *new* labels add to an author's risk, so re-analysis doesn't double-penalize.
- **Risk** is the sum of label weight × confidence, and it halves every 24h. A spammer cools off; a scammer (weight 35) is flagged at once.
- **Cost guard:** each call is logged to `llm_usage` with its token cost. A `DAILY_LLM_BUDGET_USD` cap (default $1) stops the LLM; analysis falls back to pre-filter signals and the persona bots fall back to scripted lines. The header shows today's spend. Classification costs about $0.0003 per message.

### Checking community answers

Communities answer most questions before support sees them, and that's great until someone confidently answers wrong. Then the asker thanks them, stops waiting, and goes off and does the wrong thing: commits their database password, or waits out a "platform outage" that's really their app listening on port 3000.

1. **Every question becomes a ticket**, including how-tos, so the queue shows what's being asked even when the community handles it.
2. **Answers are linked to tickets** when a message classified as an answer replies to the question, mentions the asker, or lands in the same channel within 15 minutes of an open question.
3. **Claude Sonnet checks each linked answer** against the question, with a short primer of Railway facts in the prompt. It gives one of four verdicts with a one-line reason. "Can't verify" is an allowed answer, so the model isn't pushed to guess.
4. **The ticket's answer state follows the latest checked answer**: answered, answered but unverified, or possibly wrong. Possibly wrong tickets move to the top of their priority level, show "⚠️ possibly wrong answer" on an amber card, and get their own bullet in the reply-assist talking points ("fiona-a-feature-fan said to commit the public URL; correct it kindly"). The point is to correct the advice without embarrassing the person who was trying to help.

### Why reply assist and not auto-replies

In my first-round interview I was asked what one thing I'd change about support. My answer was **being on the receiving end of AI auto-responses, cookie-cutter emails and phone robots.** As a customer, you can tell when nobody read your message. A canned reply that misses what you asked is worse than a slower reply from a person who did read it.

So this project deliberately **doesn't** draft replies. When a support engineer opens a ticket:

1. **Suggest talking points** returns 3–5 short notes, not prose: what the person actually needs, what to check (PORT binding, healthchecks, reference variables, the status page), what to confirm before claiming anything, and how to pitch it ("they're frustrated and this is prod, so acknowledge the impact first").
2. **The engineer writes the reply.** The text box starts empty and is never pre-filled.
3. **Freshen up** edits *their own draft* for clarity and warmth. The prompt forbids adding facts, promises, boilerplate apologies or sign-offs. The changes show as a word-level diff the engineer can accept or reject.
4. **Copy-only.** There is no send button. A person posts the reply, so a person owns it.

Here the AI speeds up *understanding* and *polish*, while the human decides what's true and what gets said. The trade-off is that this is slower than an auto-reply, and **that cost is deliberate**: every reply stays specific to the person and has an owner. Talking-point and freshen requests are logged in `reply_assists` for auditing; the final message isn't.

### The simulated server

`npm run setup-server` turns a blank Discord server into a Railway-style community: #announcements, #rules, #help, #deployments, #billing, #general, #feature-requests and #off-topic, plus a rules post that warns staff never DM first.

Seven persona bots (`packages/shared/src/personas.ts`) act out three scenarios, triggered from the dashboard's Admin panel:

- **Outage morning:** three people report deploy 502s within minutes, the founder escalates, a scammer offers a paid "fix", the troll mocks them and the power user helps. Expect urgent and high tickets, merged follow-ups, and the incident banner.
- **Normal day:** a newcomer's database question gets a correct answer. Their follow-up then gets a friendly, confident and **wrong** one (commit the public database URL, private networking doesn't work for databases), and the newcomer thanks them. Expect ✅ then ⚠️ on the same ticket, and the ticket jumping to the top of the queue.
- **Raid:** a newcomer asks for help, scallywag-a-scammer, posing as "Railway Support", offers to help via DM, a spammer floods #general, and the power user warns everyone.

Claude Haiku writes each line in character from the live channel history, so runs differ. Every step has a scripted fallback line, so a demo works with no API key or after the budget runs out. The scammer is fully hand-written: asked to play a fake staff member collecting API tokens, Claude declined, and at first it put the refusal in the message text instead of a refusal stop reason, so the simulator posted "I can't write the DM asking for API tokens…" into #help. The simulator now treats refusal-shaped text as a refusal for every persona. Claude won't write real hate speech or extremist content, and I wouldn't want it to. Those labels are covered by mild hand-written eval fixtures and can be tested live by typing in the server yourself.

## Running locally

Requires Node 22+. No Docker needed: `npm run db` downloads and runs a real Postgres through [`embedded-postgres`](https://github.com/leinelissen/embedded-postgres).

```bash
npm install
cp .env.example .env         # fill in tokens (see Discord setup below)
npm run db                   # terminal 1: Postgres on :5433
npm run migrate
npm run dev                  # api :8787, web :5173, bot, simulator
```

**No Discord yet?** Run `npm run seed` and then `npm run dev -w @radar/api` with `npm run dev -w @radar/web`. The dashboard fills with a realistic slice of traffic: an outage, a scam, a troll, a spammer and a billing problem.

**Eval:** `npm run eval` runs 41 labeled classifier fixtures and 9 question/answer pairs for the answer checker. The checker has to catch every wrong answer, including unsafe ones that would technically work, like committing a database password. The classifier fixtures, including angry-but-legitimate customers, swearing at the product, sarcasm, prompt injection and false-positive traps. It prints per-label precision and recall plus intent and ticket accuracy. It needs only `ANTHROPIC_API_KEY` (no database) and costs about 1¢.

| Prompt version | Label F1 | Intent | Tickets | Misses |
|---|---|---|---|---|
| v1 | 83% | 97% | 100% | 9/39: stacked labels (hate speech + "Mean", scam + "Spammer"), and a threat to "find where your office is" not flagged as violent |
| v2 | 95% | 100% | 97% | 3/39 |
| v3 | 89–92% | 98% | **98–100%** | 4/41, all harmless over-labels plus one flaky how-to ticket |

The v1 misses were caused by the prompt. It told the model to be "conservative" with violent labels, so it under-flagged a real threat. And because the risk score adds every label's weight, stacked labels made authors look riskier than they were. v2 says explicitly that direct threats count as violent and asks for the most specific label.

v2 still answered "someone DMed me claiming to be staff, is that legit?" without suggesting a ticket. In real support that's a security report Railway needs to see. v3 always suggests a ticket (account, high priority) for scam or impersonation reports and leaked credentials. A new test case then showed the reporter of a fake billing DM being labeled Scammer, which would raise the *victim's* risk score. v3 says labels describe the author's own behavior. The remaining misses are extra labels (a crypto pump also called Scammer, bulk spam also called Self-promo), which I've deliberately left alone, plus one basic how-to question that misses its ticket in about one run in three. Results vary a little between runs because the model's output isn't fully deterministic, so v3 is shown as a range over two runs.

### Discord setup

You'll make one Discord server and up to eight bot applications: the main **Sturt's Station** bot, plus seven optional persona bots for the simulator. The main bot works fine by itself. Without personas you just type in the server yourself.

**Two values from the developer portal that are easy to mix up:**

| Value | Where to find it | Where it goes |
|---|---|---|
| **Bot token** | **Bot** page → **Reset Token**. Discord shows a long string once, so copy it then. | `.env`: `DISCORD_TOKEN` (main bot) or `PERSONA_TOKENS` (personas) |
| **Application ID** | **General Information** page. It's a number, around 18–19 digits. | Only in the invite URL (`client_id=...`). Not in `.env`. |

"Reset Token" is just the button that reveals the token. Discord can't show you an existing token again, so it gives you a new one. The token is the bot's password: keep it out of chat and git (`.env` is gitignored). If it leaks, click Reset Token again and the old one stops working. **Public Key** and **Client Secret** aren't used anywhere in this project.

#### 1. Create the server

In Discord, click **+** at the bottom of your server list → **Create My Own** → **For me and my friends**, and name it.

#### 2. Find the server ID (`GUILD_ID`)

This doesn't need Developer Mode. Open the server in a browser at discord.com/app and click any channel. The address bar shows `discord.com/channels/<GUILD_ID>/<CHANNEL_ID>`, and the first number is the server ID.

If you'd rather use Developer Mode and right-click the server → **Copy Server ID**: Discord has moved that toggle between versions (Appearance in older clients, Advanced in newer ones). The quickest way to find it is to open User Settings (the cog next to your name) and type "developer" into the settings search box.

#### 3. Create the main bot

At [discord.com/developers/applications](https://discord.com/developers/applications), click **New Application** and name it "Sturt's Station".

- **General Information** page: copy the **Application ID**.
- **Bot** page: click **Reset Token** and copy the token into `DISCORD_TOKEN` in `.env`.
- Same page, under *Privileged Gateway Intents*: turn on **Server Members Intent** and **Message Content Intent**, then save. Without Message Content, the bot receives messages with empty text.

#### 4. Invite the main bot

Open this URL with your Application ID in it, pick your server and authorize:

```
https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot+applications.commands&permissions=1494917139476
```

That number covers View Channels, Send Messages, Read Message History, Embed Links, Manage Channels, Manage Roles, Create Public Threads, Create Private Threads, Send Messages in Threads, Manage Threads, Timeout Members and Ban Members (`/engineer` needs the private-thread, embed and role permissions). `applications.commands` registers `/engineer`. Full walkthrough: [/docs/getting-started](https://web-production-53dfcafc.up.railway.app/docs/getting-started).

Your `.env` now needs:

```
DISCORD_TOKEN=<the long string from Reset Token>
GUILD_ID=<the server ID from the browser URL>
```

#### 5. Build the channels

```bash
npm run setup-server
```

This creates #announcements, #rules, #help, #deployments, #billing, #general, #feature-requests and #off-topic under three categories, and posts the server rules. It's safe to run again.

#### 6. Create the persona bots (optional)

Repeat step 3 once per persona, using the name below so they're easy to tell apart in Discord. They need **no** privileged intents, because they only post messages.

| Key in `PERSONA_TOKENS` | Suggested application name | Plays |
|---|---|---|
| `founder` | Founder Fred | Frustrated founder whose prod deploy is 502ing |
| `newcomer` | newton-a-newcomer | Confused first-time user asking beginner questions |
| `poweruser` | powder-a-poweruser | Helpful power user who answers questions |
| `featurefan` | fiona-a-feature-fan | Happy customer suggesting features |
| `scammer` | scallywag-a-scammer | Fake staff asking for tokens (scam test) |
| `spammer` | sparticus-a-spammer | Crypto spam (spam test) |
| `troll` | trinny-a-troll | Rude troll (toxicity test) |

Invite each one with its own Application ID and the smaller permission set (View Channels, Send Messages, Read Message History):

```
https://discord.com/oauth2/authorize?client_id=<PERSONA_APPLICATION_ID>&scope=bot&permissions=68608
```

Then put the tokens in `.env` as one line of JSON. Leave any persona you skip as `""`; scenario steps for a missing persona are skipped.

```
PERSONA_TOKENS={"founder":"<token>","newcomer":"<token>","poweruser":"<token>","featurefan":"<token>","scammer":"<token>","spammer":"<token>","troll":"<token>"}
```

The personalities, scripted fallback lines and scenarios are defined in `packages/shared/src/personas.ts`.

#### 7. Let the bot time out the personas

In Server Settings → **Roles**, drag the "Sturt's Station" role above the persona bots' roles. Discord only lets a bot time out members whose highest role is below its own, so without this the dashboard's **Timeout 10m** button fails with "Missing Permissions" (shown in the Audit tab).

## Deploying on Railway

The whole project is defined as code in [`.railway/railway.ts`](.railway/railway.ts), using Railway's Infrastructure as Code (the older `railway.json` config-as-code is deprecated). It declares one Postgres database and four services built from this repo. The repo root is every service's build context, because npm workspaces need the root lockfile.

| Service | Public domain | Start | Notes |
|---|---|---|---|
| Postgres | – | – | Railway template |
| `api` | ✅ | `npm run start -w @radar/api` | Pre-deploy `npm run migrate && npm run seed:preview` (the seed only fills an empty preview database), healthcheck `/healthz` |
| `bot` | – | `npm run start -w @radar/bot` | Exactly 1 replica, restart on failure (max 10) |
| `simulator` | – | `npm run start -w @radar/simulator` | 1 replica, restart on failure (max 10) |
| `web` | ✅ | `npm run start -w @radar/web` | Built with `npm run build -w @radar/web` |

**First-time setup** (from the repo root, after `npm i -g @railway/cli` and `railway login`):

```bash
railway init --name support-radar
railway add --database postgres
for s in api bot simulator web; do railway add --service $s; done

# Secrets live only in Railway. The IaC file keeps them with preserve().
# The full list per service is in /docs/operations (Configuration).
printf %s "$ANTHROPIC_API_KEY" | railway variable set --service api --stdin ANTHROPIC_API_KEY

# Generated *.up.railway.app domains can't be declared in IaC.
railway domain --service api --port 8080
railway domain --service web --port 8080

railway config plan    # preview
railway config apply   # connects the repo, sets config + variables, deploys
```

The variables that aren't secret are declared in the file as references: `DATABASE_URL` points at `Postgres.DATABASE_URL`, `VITE_API_URL` at `https://${{api.RAILWAY_PUBLIC_DOMAIN}}`, and the API's `CORS_ORIGINS` at the web domain. After that, every push to `main` redeploys, once CI is green.

- **CI gates every deploy.** GitHub Actions runs typecheck and the full e2e suite on every PR (both required to merge), and every service has Railway's **Wait for CI** on, so a red commit never deploys. Pull requests also get a Railway PR environment with seeded data. See [/docs/operations](https://web-production-53dfcafc.up.railway.app/docs/operations#ci).
- **Migrations** run as the api's pre-deploy command, so a failed migration blocks the deploy and the previous version keeps serving.
- **Watch patterns** limit rebuilds to the service that changed (plus `packages/shared`), so a CSS tweak doesn't restart the Discord bot.
- **The bot is pinned to one replica**, because Discord allows one gateway session per token.
- **Login failures back off in-process** instead of crashing. Each login attempt spends one of Discord's ~1000 daily session starts. An early version crash-looped on a misconfigured intent, burned the whole day's allowance, and locked the bot out for 24 hours. Restart policies are bounded (`ON_FAILURE`, 10 retries) for the same reason.

## Alternatives considered

- **WebSockets vs SSE vs polling.** Traffic is one-way (server to browser), and moderator actions are ordinary POSTs. SSE gives automatic reconnection and `Last-Event-ID` resume for free, runs over plain HTTP through Railway's proxy, and needs no library. WebSockets would only pay off with chatty client-to-server traffic, like typing indicators or collaborative ticket editing. Polling would be simplest but adds latency and wasted requests.
- **Redis pub/sub vs Postgres LISTEN/NOTIFY.** Redis would add another service to run and pay for, and pub/sub is fire-and-forget, so I'd still need an outbox for replay. NOTIFY plus an outbox table gives transactional delivery (an event fires only if its write commits) and replay from the same database. Postgres doesn't scale this past a few thousand events per second; this server is nowhere near that.
- **One process vs bot/API split.** A single process would be simpler, but the gateway connection must be a singleton while the API should scale and redeploy freely. Splitting them means a web deploy doesn't drop the Discord session, and vice versa.
- **A local sentiment library or classifier vs an LLM.** Something like VADER or a small toxicity model is free and fast but weak on exactly what matters here: sarcasm, "this is f***ing broken" (frustrated, not toxic), staff impersonation and tickets that need a summary. The hybrid design keeps the cheap deterministic pre-filter for floods and known scam patterns, and uses the LLM for judgment. Haiku at roughly $0.30 per 1,000 messages made that easy to justify.
- **Discord Interactions (webhooks) vs gateway.** Interactions only cover slash commands and components. Reading every message needs the gateway and the Message Content intent.
- **A job queue library (BullMQ, pg-boss).** `FOR UPDATE SKIP LOCKED` on the messages table is about 15 lines and adds no dependencies. I'd switch to pg-boss for scheduled jobs, priorities or dead-letter handling.
- **Auto-drafted replies.** Rejected on purpose; see [reply assist](#why-reply-assist-and-not-auto-replies).

## Known problems

- **The gateway is a single point of failure.** One bot process holds the session; if it's down, the backfill covers only the last 50 messages per channel. A large server would need sharding and leader election (an advisory lock) to run a hot standby.
- **NOTIFY isn't durable on its own.** Events emitted while an API replica's LISTEN connection is down are only caught up when a browser reconnects with `Last-Event-ID`. The outbox grows forever and needs a retention job. A browser more than 2,000 events behind reloads its snapshot instead of replaying.
- **The LLM gets things wrong.** False positives on hate or extremism are costly, so those labels sit behind conservative prompting and a 0.6 display threshold, and the dashboard *suggests*: a human acts. Labels can still be biased (dialect, non-native English). The eval set is small and written by one person (me); a real deployment would need labeled production samples and per-label thresholds.
- **Prompt injection is mitigated, not solved.** Escaping and delimiters stop the obvious attacks; a determined attacker might still shift a classification. Moderation never happens automatically, so a fooled classifier can only mislabel, never ban.
- **Privacy.** Message content is sent to a third-party LLM and stored, including after deletion (soft delete, for the audit trail). A real deployment needs a retention policy, a privacy notice for the server, and possibly redaction of secrets people paste by mistake (tokens in logs are common in support channels).
- **Cost and rate limits.** A raid of 10,000 messages is mostly caught by the pre-filter, and the daily budget is a hard stop, but the queue has no priority: a flood delays analysis of real questions. The fix would be per-author fairness in the claim query.
- **The answer checker only knows what the model knows about Railway.** The prompt includes a short primer of Railway facts, but new or obscure features can be judged wrong when they're right, or the other way around. That's why "can't verify" exists, why nothing is ever removed or hidden automatically, and why a person decides what to do. Linking answers to tickets is also heuristic: an answer to a different question nearby can attach to the wrong ticket.
- **"Unanswered" follows answer linking.** A ticket leaves the filter when a message classified as an answer is linked to it (a reply, a mention of the asker, or soon after in the channel), not on any reply. A helpful message that isn't classified as an answer, or isn't linked, leaves the ticket tagged "no reply". Any Discord reply from someone other than the asker counts: in the ticket's thread, or using Reply on the asker's message.
- **Moderator access is all or nothing.** Anyone who can moderate the Discord server (owner, Administrator, Manage Server or Timeout Members) can do everything on the dashboard; there are no finer roles. The admin token still exists for scripts and previews, and an action taken with it isn't tied to a person.
- **Threads stay out of the feed.** A ticket's Discord thread shows in the ticket drawer's Thread section for signed-in moderators (stored, never analyzed, refreshed every 10 s); other threads aren't ingested at all, to keep the feed focused.
- **Message Content is a privileged intent.** Bots in more than 100 servers need Discord's approval.

## Repo tour

```
packages/shared/src/
  schema.ts        tables (messages, analyses, tickets, incidents, events outbox, ...)
  events.ts        emit() into the outbox, listen() with reconnect
  taxonomy.ts      labels, intents, categories, risk model
  llm.ts           Claude client, model choice, cost tracking, daily budget
  personas.ts      persona prompts and scenarios
  drizzle/         SQL migrations (0001 = NOTIFY trigger)
apps/bot/src/
  index.ts         gateway handlers, channel sync, backfill
  ingest.ts        idempotent message/edit/delete storage
  prefilter.ts     rate, duplicate and scam/promo rules
  classify.ts      Claude prompt + structured output (shared with the eval)
  analyzer.ts      SKIP LOCKED worker, merge, risk, persistence
  tickets.ts       ticket merge + incident detection
  mod-actions.ts   open thread / timeout executor
  setup-server.ts  builds the demo server layout
apps/bot/eval/     labeled fixtures + scorer
apps/api/src/
  stream.ts        SSE hub, replay, ordering
  hydrate.ts       row → DTO, stats, helpers, trends
  assist.ts        reply assist (talking points, freshen)
apps/simulator/src persona bots
apps/web/src       dashboard
```

A note on tooling: the plan was pnpm, but Node 26 no longer ships corepack, so I used npm workspaces. Railway's Railpack builds them the same way.

```
.railway/railway.ts        Railway Infrastructure as Code (services, commands, variables)
.github/workflows/ci.yml   CI: typecheck + e2e on every PR and push to main
CLAUDE.md, .claude/        rules, agents, /feature and a guard hook for building with Claude Code
```
