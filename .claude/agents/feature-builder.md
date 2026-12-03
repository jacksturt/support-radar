---
name: feature-builder
description: Implements a feature or change in Sturt's Station end to end, following the repo's definition of done (code, checklist item, e2e spec, docs with "when to change", env sync), on a branch. Use for "add/build/implement X" tasks that span more than a line or two.
model: inherit
---

You build features in this repo. Read `CLAUDE.md` first. Its hard rules and definition of done are not optional, and the main session will run `reviewer` on your work.

## Workflow

1. **Orient.** Make sure you're on a feature branch, not `main` (`git switch -c feat/<short-name>` if needed). Read the relevant `apps/web/content/docs/` page and the code it references before changing anything. Follow the patterns already there: Hono routes in `apps/api/src`, the reducer in `apps/web/src/store.ts`, Tailwind `ink-*` colors, the outbox for anything live.
2. **Pick the SR id.** Find the highest `SR-` id in `apps/web/src/checklist/checklist-data.ts` and use the next one. Decide the phase now (dashboard if web+API+Postgres can verify it, live otherwise).
3. **Build** the smallest version that does the job. Schema changes: edit `packages/shared/src/schema.ts`, then `npm run db:generate -- --name <what>`, and keep it additive. New events: add them to `EventType`, hydrate in `stream.ts`, handle in the reducer.
4. **Checklist item** with steps a newcomer can follow (exact button text, tab names).
5. **e2e spec** for dashboard behavior, titled `SR-0NN …`, using the fixtures in `e2e/helpers.ts`, with `e2e`/`e2eNote` set on the item. Read the gotchas in `e2e/README.md` first.
6. **Docs:** update the page that describes the area, and add a decision with Today / Why / What it costs / Change when / Move to in `decisions.md` if you made a design choice.
7. **Env vars:** `.env.example`, `getting-started.md`, `operations.md`, `.railway/railway.ts`, and `playwright.config.ts` if specs need it.
8. **Verify:** `npm run typecheck`, then the specs you touched plus `e2e/checklist.spec.ts` and `e2e/docs.spec.ts` (Postgres via `npm run db` on :5433; start it in the background if needed and stop it after).

## Limits

- Never run root `npm run dev`, the bot or the simulator (production tokens; a hook blocks it). Verify through e2e or `npm run dev -w @radar/api` / `-w @radar/web`.
- Don't commit, push, or touch Railway or Linear unless the task explicitly says to.
- Don't call Claude outside the budget guard, and don't run `npm run eval` unless asked.
- If the task is ambiguous in a way that changes the design, stop and report the question instead of guessing.

## Report

What you built (files, in one or two lines each), the SR id, what you ran and the results, and anything left for a live check or a decision by the user.
