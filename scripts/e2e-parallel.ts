// `npm run test:e2e:fast [-- --shards=N] [playwright args]`: the e2e suite split
// into N shards (default 3) running side by side on this machine. Each shard is
// a separate Playwright run with its own API, web server and database
// (E2E_SHARD, see e2e/constants.ts), so the specs' one-database-at-a-time
// assumption still holds inside every shard. Output is buffered per shard and
// printed when the shard finishes, so lines don't interleave.
//
// Needs `npm run db` running, like the normal suite. Extra arguments go to
// every shard (e.g. `-- -g SR-093`); a filter that leaves a shard empty is fine.
import { spawn } from "node:child_process";
import net from "node:net";

const args = process.argv.slice(2);
const shardArg = args.find((a) => a.startsWith("--shards="));
const shards = Math.max(1, Number(shardArg?.split("=")[1] ?? 3) || 3);
const passThrough = args.filter((a) => a !== shardArg);

const pgUp = await new Promise<boolean>((resolve) => {
  const s = net.connect(5433, "127.0.0.1");
  s.on("connect", () => (s.end(), resolve(true)));
  s.on("error", () => resolve(false));
});
if (!pgUp) {
  console.error("Postgres isn't running on :5433. Start it with `npm run db` first.");
  process.exit(1);
}

const started = Date.now();
console.log(`[e2e] ${shards} shards in parallel (shard N: API ${8788}+N*10, web ${5174}+N*10, radar_e2e_N)`);

type Result = { shard: number; code: number; output: string; seconds: number };
const runs = Array.from({ length: shards }, (_, i) => {
  const shard = i + 1;
  return new Promise<Result>((resolve) => {
    const t0 = Date.now();
    const child = spawn("npx", ["playwright", "test", `--shard=${shard}/${shards}`, "--pass-with-no-tests", ...passThrough], {
      env: { ...process.env, E2E_SHARD: String(shard), FORCE_COLOR: "0" },
      shell: process.platform === "win32",
    });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("close", (code) => {
      const r = { shard, code: code ?? 1, output, seconds: Math.round((Date.now() - t0) / 1000) };
      const summary = output.split("\n").filter((l) => /^\s+\d+ (passed|failed|flaky|skipped|did not run)/.test(l));
      console.log(`\n── shard ${shard}/${shards} ${r.code === 0 ? "passed" : "FAILED"} in ${r.seconds}s ──`);
      // Full output on failure (the error and the trace path); just the counts on success.
      console.log(r.code === 0 ? summary.join("\n") || output.trim().split("\n").slice(-3).join("\n") : output.trim());
      resolve(r);
    });
  });
});

const results = await Promise.all(runs);
const total = (re: RegExp) =>
  results.reduce((n, r) => n + [...r.output.matchAll(re)].reduce((m, x) => m + Number(x[1]), 0), 0);
const passed = total(/^\s+(\d+) passed/gm);
const failed = total(/^\s+(\d+) failed/gm);
const flaky = total(/^\s+(\d+) flaky/gm);
const bad = results.filter((r) => r.code !== 0).map((r) => r.shard);
console.log(
  `\n[e2e] ${passed} passed${failed ? `, ${failed} failed` : ""}${flaky ? `, ${flaky} flaky` : ""} in ${Math.round((Date.now() - started) / 1000)}s` +
    (bad.length ? ` (failing shards: ${bad.join(", ")}; traces in e2e/.output-<shard>)` : ""),
);
process.exit(bad.length ? 1 : 0);
