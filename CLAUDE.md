# Sturt's Station: instructions for Claude

A Discord support community feeds a live triage dashboard; Claude classifies messages and checks answers; urgent tickets go to Linear; everything deploys on Railway. The user-facing name is **Sturt's Station**; the repo, Railway project and package ids are still `support-radar` / `@radar/*` (don't rename them).

Layout: npm workspaces `apps/api` (Hono, SSE), `apps/bot` (discord.js, analyzer), `apps/simulator` (persona bots), `apps/web` (React/Vite dashboard and `/docs`), `packages/shared` (Drizzle schema, events). Postgres outbox + `NOTIFY` drives the live stream. Start with `apps/web/content/docs/overview.md`; the edit → verify loop per layer is in `contributing.md`.

## Hard rules

- **Never run the bot or simulator locally with the production tokens** in `.env` (`DISCORD_TOKEN`, `PERSONA_TOKENS`). Two processes on one token race for every message and slash command. That includes root `npm run dev`, which starts all four services. Run `npm run dev -w @radar/api` and `-w @radar/web` on their own. A hook enforces this.
- **Secrets never go in git or in output.** `.env` is gitignored; don't print its values. Set Railway secrets through stdin (`printf %s "$V" | railway variable set --service api --stdin NAME`). The repo is public.
- **`main` is production.** Pushing to it deploys. Work on a branch, open a PR, and let CI (`typecheck`, `e2e`) go green. Commit and push only when the user asks; merging is the user's call. A hook blocks pushes to `main`.
- **Keep the LLM budget guard** (`DAILY_LLM_BUDGET_USD`). Nothing should call Claude without going through it (except `npm run eval`, which runs with `track: false` by design).
- Refer to people as they/them unless told otherwise.

## Definition of done for a change

1. **Code** plus `npm run typecheck`.
2. **Checklist:** add or update an item in `apps/web/src/checklist/checklist-data.ts` (next free `SR-` id; never renumber; steps a newcomer can follow with exact button text). `phase: "dashboard"` if web+API+Postgres can verify it, `"live"` if it needs Discord, Claude, Linear or Railway.
3. **e2e spec** for dashboard items: title starts with the SR id, and the item's `e2e`/`e2eNote` updated. `e2e/checklist.spec.ts` fails if they disagree.
4. **Docs** in `apps/web/content/docs/`: what it does, why, and **when to change it** (a measurable trigger) in `decisions.md`. Code references are `[[path#needle|label]]`; `docs.spec.ts` fails if a needle stops matching.
5. **New env var:** add it to `.env.example`, `getting-started.md`, `operations.md`'s config table and `.railway/railway.ts` in the same change.
6. **Schema:** additive migrations only (`npm run db:generate -- --name <what>`).

## Testing

- `npm run typecheck`: all workspaces.
- `npm run db` (embedded Postgres on :5433, leave running), then `npm run test:e2e:fast` (the whole suite in 3 parallel shards, ~2 min) or `npx playwright test` (one process, ~4 min; `--list` for the count). Each local shard gets its own ports and database via `E2E_SHARD` (`e2e/constants.ts`); CI runs the same 3 shards on separate runners. One check: `npx playwright test -g SR-014`. One file: `npx playwright test e2e/docs.spec.ts`.
- The suite sets its own env in `playwright.config.ts` (CI has no `.env`): anything a spec needs must be set there.
- Gotchas (strict-mode "Close" vs "Closed" and other short filter labels, reply previews) are in `e2e/README.md`. Read it before writing a spec.
- `npm run eval` costs real money (~$0.03); only run it for classifier or prompt changes.

## Railway

Infrastructure is `.railway/railway.ts`. Preview with `railway config plan`; `railway config apply --yes` changes production, so ask first. On Windows, in PowerShell, first set `$env:_ = (Get-ChildItem "$env:APPDATA\npm\node_modules\@railway\cli" -Recurse -Filter railway.exe)[0].FullName`. Logs: `railway logs --service <api|bot|simulator|web>`.

## Agents

`.claude/agents/`: `test-runner` runs suites and reports (never edits), `reviewer` checks a diff against the rules above, `feature-builder` implements a feature end to end, `live-qa` checks production against the live checklist items (observes only). `/feature <what>` chains build → test + review → fix rounds. See `.claude/README.md`.
