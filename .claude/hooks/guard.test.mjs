// Cases for guard.mjs: node .claude/hooks/guard.test.mjs (exit 1 on any failure).
// B = must block (exit 2), A = must allow (exit 0). Add a case for every gap you fix.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const guard = fileURLToPath(new URL("./guard.mjs", import.meta.url));
const repo = fileURLToPath(new URL("../..", import.meta.url));
const run = (cmd) =>
  spawnSync("node", [guard], { input: JSON.stringify({ tool_input: { command: cmd }, cwd: repo }) }).status;
const B = 2, A = 0;
const cases = [
  // bot / simulator / root dev
  [B, "npm run dev"],
  [B, "cd /c/dev/support-radar && npm run dev"],
  [B, "npm run dev -w @radar/bot"],
  [B, "npm run start --workspace=@radar/simulator"],
  [B, "npx tsx apps/bot/src/index.ts"],
  [B, "cd apps/bot && npm start"],
  [B, "cd apps/simulator; npx tsx src/index.ts"],
  [B, "npm start -w ./apps/bot"],
  [B, "npm run start --workspace apps\\bot"],
  [B, "railway run npm run dev -w @radar/bot"],
  [B, "railway run -s bot npm start -w @radar/bot"],
  [B, "FOO=1 npm run dev"],
  [B, 'npx concurrently "npm run dev -w @radar/bot" "npm run dev -w @radar/web"'],
  [B, 'bash -c "npm run dev"'],
  [B, 'bash -c "cd apps/bot && npm start"'],
  [B, "sleep 1 & npm run dev"],
  [A, "echo it's && npm run dev"], // bash: unterminated quote, nothing runs
  [B, "cat > x <<EOF\ndon't\nEOF\nnpm run dev"],
  [B, 'echo "ok" && npm run dev'],
  // push
  [B, "git push origin main"],
  [B, "git push origin HEAD:main"],
  [B, "git push origin +main"],
  [B, 'git push origin "main"'],
  [B, "git push --all origin"],
  [B, "git push --mirror origin"],
  [B, "git -C . push origin main"],
  [B, "git push -f origin HEAD:refs/heads/main"],
  // allowed
  [A, "npm run dev -w @radar/web"],
  [A, "npm run dev -w @radar/api -- --port 9000"],
  [A, "cd apps/web && npm run dev"],
  [A, 'grep -rn "npm run dev" docs'],
  [A, "git push -u origin dev/claude-agents"],
  [A, "git push"],
  [A, "git push origin feat/maintenance"],
  [A, "npm run typecheck"],
  [A, "npx playwright test"],
  [A, "npm run db"],
  [A, "npm run start -w @radar/api"],
  [A, 'git commit -m "docs: never npm run dev; use -w"'],
  [A, 'echo "x && npm run dev" > notes.txt'],
  [A, "railway logs --service bot"],
  [A, "gh pr merge 3"],
];
let bad = 0;
for (const [want, c] of cases) {
  const got = run(c);
  if (got !== want) bad++;
  if (got !== want) console.log("FAIL want", want, "got", got, "|", c);
}
console.log(bad ? `${bad} of ${cases.length} FAILED` : `all ${cases.length} ok`);
process.exit(bad ? 1 : 0);
