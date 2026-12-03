# Testing

Testing has two halves. This file is only a signpost.

| What | Where |
|---|---|
| **QA checklist**: every user-facing feature, with steps for someone new to the app (click an item or its "Steps" button), pass / fail / weird marks saved in your browser, and e2e coverage per item | `/checklist` (or `/dev/checklist`) in the dashboard: live at https://web-production-53dfcafc.up.railway.app/checklist, locally http://localhost:5173/checklist after `npm run dev -w @radar/web`. Data: [`apps/web/src/checklist/checklist-data.ts`](apps/web/src/checklist/checklist-data.ts) |
| **Automated e2e** (Playwright): how to run it, how it's isolated, how to add a spec, and the gotchas | [`e2e/README.md`](e2e/README.md) |
| **Classifier and answer-checker eval** | `npm run eval` (~$0.03), see [`/docs/simulator-and-eval`](https://web-production-53dfcafc.up.railway.app/docs/simulator-and-eval) |

```bash
npm run db          # embedded Postgres, leave running
npm run test:e2e:fast  # Playwright in 3 parallel shards, ~2 min
npm run test:e2e       # Playwright in one process, ~4 min
npm run eval        # needs ANTHROPIC_API_KEY
```

**In CI:** every pull request runs typecheck and the full e2e suite (split across 3 runners) on GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)). Both are required checks, so a PR can't merge until they pass, and Railway won't deploy a `main` commit until they pass either. See [Operations → CI](https://web-production-53dfcafc.up.railway.app/docs/operations#ci).

Checklist ids (`SR-001`…) are stable, and a spec covering one starts its title with that id. `e2e/checklist.spec.ts` fails if the checklist and the specs disagree about what's covered.
