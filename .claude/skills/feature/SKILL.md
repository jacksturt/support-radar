---
name: feature
description: Build a feature in Sturt's Station through the full loop (feature-builder, then test-runner, then reviewer, with fix rounds) and stop before committing. Usage: /feature <what to build> [--worktree]
disable-model-invocation: true
---

# /feature

Runs the repo's build → test → review loop with the project agents, so every feature meets the definition of done in `CLAUDE.md` without anyone retyping the steps.

The request is the text after `/feature`. If it's empty, ask what to build and stop.

## 1. Branch

If the current branch is `main`, create `feat/<short-kebab-name>` from an up-to-date `main` (`git pull --ff-only` first). If you're already on a feature branch, stay on it.

**`--worktree`:** run the builder with `isolation: "worktree"` so the main checkout stays free. Two checkouts can run e2e at once if they use different shards: tell the worktree builder to run its specs with `E2E_SHARD=7` (or any number above 3), which gives it its own ports and `radar_e2e_7` database. A new worktree also needs `npm ci` and has no `.env`, which is fine for e2e (`playwright.config.ts` sets what it needs). Without the flag, work in place.

## 2. Build

Spawn **feature-builder** with the request, the branch name, and anything from this conversation that bears on the design. Ask it to report the files changed, the SR id, the phase, and its own test results.

If it comes back with a design question, ask the user and stop. Don't guess.

## 3. Test and review

Run these two in parallel, both on this branch:

- **test-runner:** typecheck, the specs feature-builder touched, `e2e/checklist.spec.ts` and `e2e/docs.spec.ts`.
- **reviewer:** the branch diff against `origin/main`, plus uncommitted changes.

## 4. Fix rounds

If test-runner reports failures, or reviewer reports **block** or **should fix** findings, send them to the same feature-builder (SendMessage, so it keeps its context) and repeat step 3. Stop after **2 rounds**: report what's still failing rather than looping. Nits go in the report; don't do a fix round for them.

## 5. Report and stop

Tell the user:

- what was built, in two or three lines, and its SR id and phase;
- test results (counts) and the reviewer's verdict, with any nits left;
- for live items, what the user has to check by hand after deploy.

Then ask whether to commit, push and open a PR. Don't do it unasked. Before opening the PR, run the full e2e suite (test-runner, "everything") if it hasn't run in full on this branch.
