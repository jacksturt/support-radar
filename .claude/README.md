# Claude Code setup

Project config for [Claude Code](https://claude.com/claude-code), committed so every session (and every teammate) gets the same rules. The rules themselves are in [`../CLAUDE.md`](../CLAUDE.md).

| File | What |
|---|---|
| `agents/test-runner.md` | Runs typecheck and e2e (or the subset a change touches), reports failures with a diagnosis. Never edits. Sonnet, to keep it cheap. |
| `agents/reviewer.md` | Checks a diff against CLAUDE.md's hard rules and definition of done: secrets, env sync, checklist ids, specs, docs, schema. Read-only. |
| `agents/feature-builder.md` | Builds a feature end to end on a branch: code, checklist item, spec, docs, env. Doesn't commit or push. |
| `agents/live-qa.md` | Walks the checklist's live items against production: Railway logs, deployments, config drift, public endpoints, CI. Says what's verified, what needs a human, and what's broken. Observes only. Sonnet. |
| `skills/feature/SKILL.md` | `/feature <what> [--worktree]`: runs feature-builder, then test-runner and reviewer in parallel, up to 2 fix rounds, then stops and asks before committing. |
| `hooks/guard.mjs` | Blocks starting the bot or simulator locally (production tokens) and pushing to `main` (production), from Bash and PowerShell. Unwraps `railway run`, `bash -c`, `concurrently`, `cd apps/bot && …` and env prefixes. Wired in `settings.json`. |
| `hooks/guard.test.mjs` | 42 block/allow cases: `node .claude/hooks/guard.test.mjs` after any change to the guard. Run it off `main` (the bare `git push` case expects a feature branch). |
| `settings.json` | Shared settings: the hook. Personal settings go in `settings.local.json` (gitignored). |

## Using the agents

**`/feature <what to build>`** runs the whole loop:

1. **feature-builder** builds it on a branch.
2. **test-runner** and **reviewer** run in parallel.
3. Failures and block/should-fix findings go back to the same feature-builder, for at most 2 rounds.
4. It reports and asks before committing. You open the PR; CI runs the same checks; you merge.

Add `--worktree` to build in a separate git worktree while you keep using the main checkout. Two checkouts can run e2e at once if they use different shards (`E2E_SHARD=7` in the worktree gets its own ports and database). `npm run test:e2e:fast` uses shards 1-3.

You can also call any agent by name: "have test-runner run everything", "run reviewer on this branch", "live-qa: is production OK?" (after a deploy or before a demo).

`/agents` in Claude Code lists and edits them.

## Changing these

- **A rule changes** (new env var location, new doc convention): edit `CLAUDE.md`. Agents read it, so they don't need editing too.
- **The guard blocks something legitimate** (e.g. you have a separate test bot token and want to run the bot): run it yourself in a terminal; the hook only applies to Claude's tool calls. If it keeps happening, add an exception in `guard.mjs`.
- **When to add an agent:** when you keep giving the same long instructions for one kind of task. Candidates here: a `docs-writer` once docs changes outnumber code changes; per-worktree ports and databases once parallel feature work is routine (so two worktrees can run e2e at once).
