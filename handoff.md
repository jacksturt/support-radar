# Handoff

Status as of 2026-11-27, written so work can pick up on another machine. The README has the full design. This file covers what has been done, what's live and what's left.

## What this is

Railway Senior Software Engineer, Support take-home (round 2), called **Support Radar**. A Discord bot streams a support server's messages through an API into a live web dashboard. Claude triages each message: intent, category, ticket suggestions, bad-actor labels, incident detection and checking of community answers. It has to be deployed on Railway and walked through in the 60-minute interview: 25 minutes of code walkthrough and 15 minutes of support philosophy.

## Ground rules (decided earlier, keep them)

- **No auto-replies and no send button.** Reply assist suggests bullets and can "freshen up" a draft the human wrote. Output is copy-only. This comes from the first-round interview answer about hating robot and cookie-cutter support, and the README explains it.
- **LLM budget is about $5 in total.** The daily budget guard stays on. Spend so far is about $0.10.
- **Secrets never go in git.** `.env` is gitignored. Railway secrets are set from `.env` via stdin and kept in IaC with `preserve()`.
- Classifier and personas use `claude-haiku-5-5`. Reply assist and the answer checker use `claude-sonnet-5-5`, with server-side fallbacks.

## What's built (all pushed to `main`, all deployed)

- **Monorepo** (npm workspaces, TypeScript, tsx at runtime): `apps/bot`, `apps/api`, `apps/simulator`, `apps/web`, `packages/shared`.
- **Postgres as the event bus:** a transactional outbox (`events` table), a `pg_notify` trigger, LISTEN in each API replica, and `FOR UPDATE SKIP LOCKED` as a work queue.
- **Streaming:** two-phase SSE (the message first, then its analysis) with Last-Event-ID replay, plus a backfill of recent history when the bot boots.
- **Analysis:** a regex pre-filter, then the Claude classifier, then a risk score that decays over time, tickets that merge follow-ups, and an incident banner when 3 or more people report deploy/build/networking issues within 10 minutes.
- **Community answer checking** (the most recent work): every Railway question gets a ticket. When someone answers, the answer is linked to the ticket and Sonnet judges it correct, partial, incorrect or unsure. Tickets with wrong answers sort to the top and show in the Unanswered tab, and reply-assist talking points include a gentle correction.
- **Persona simulator:** 7 persona bots and 3 scenarios (outage, normal day, raid). The scammer's lines and the wrong-answer step are hand-scripted, because Claude refuses to write them in character.
- **Eval** (`npm run eval`, needs no database): latest run had label F1 87%, intent 100%, tickets 100%, wrong answers caught 4/4, right answers passed 4/4, cost about $0.03, PASS. One flake: a threat was once labeled toxic instead of violent_extremism.
- **Railway deploy via IaC** in `.railway/railway.ts`. The `railway.json` config-as-code format is deprecated. Apply with `npx railway config plan` and then `npx railway config apply --yes`.

## Live

- Web: https://web-production-53dfcafc.up.railway.app
- API health: https://api-production-ea6c4345.up.railway.app/healthz
- Railway project `64fabd28-4773-4263-b8b2-f51df5aa3f9b`, environment `96682b4e-252c-49ab-b610-3877a05bf4b3`
- Services: Postgres, api, bot, simulator and web, all deployed from GitHub `jacksturt/support-radar` on `main`

## Setting up on a new PC

1. `git clone https://github.com/jacksturt/support-radar.git`, then `npm install` (Node 22 or newer).
2. **Copy `.env` across by hand** (USB, password manager and so on). It is not in git. It holds `ANTHROPIC_API_KEY`, `DISCORD_TOKEN`, `PERSONA_TOKENS`, `GUILD_ID`, `ADMIN_TOKEN` and `DATABASE_URL`. `.env.example` lists them.
3. Local DB: `npm run db` starts embedded Postgres on port 5433, in a new `.pgdata/`. Then run `npm run migrate`, plus `npm run seed` if you want demo data.
4. `npm run dev` runs api, bot, simulator and web together.
5. Railway CLI: `npx railway login`, then `npx railway link` to the project above. `railway ssh` needs an SSH key registered from that machine (`npx railway ssh keys add`).
6. npm 11 may ask you to approve the install scripts for esbuild and embedded-postgres: `npm install-scripts approve`.

## Lessons learned (they cost time)

- Discord privileged intents (Message Content, Server Members) must be enabled on the **main bot's** application, not on a persona's.
- A crash-looping bot burns through Discord's daily session-start limit (about 1000). That's why the bot backs off in-process and Railway's restart policy is `ON_FAILURE` ×10.
- On Railway's SSH shell npm isn't on PATH: `export PATH=/mise/installs/node/22.23.5/bin:$PATH`.
- On Windows the embedded DB needs the `UTF8` / `C` locale init flags (already in `scripts/dev-db.ts`), or emoji break it.

## To do before the interview

- [ ] **Move to a fresh Discord server for the interview** (planned). Steps: create the server, update `GUILD_ID` on the Railway bot and simulator services, run `npm run setup-server`, invite the main bot and all 7 persona bots, and reset the production DB.
- [ ] Replace the placeholder Discord invite link in the README.
- [ ] Make the GitHub repo public, or add the reviewers. It's private now.
- [ ] Optional: give the main bot less than Administrator. It only needs to read, manage threads and time out members.
- [ ] Optional: make the threat-labeling rule stronger, to fix the one eval flake.
- [ ] Rehearse the walkthrough: the message → SSE path, the analysis pipeline, answer checking, and why reply assist has no send button.
