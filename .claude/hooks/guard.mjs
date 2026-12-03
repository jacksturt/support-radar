// PreToolUse guard for Claude Code (wired in .claude/settings.json).
// Blocks the two mistakes that are expensive in this repo:
//   1. Starting the Discord bot or simulator locally. .env holds the
//      production tokens, and a second process on them races the deployed bot
//      for every message and slash command. Root `npm run dev` starts both.
//   2. Pushing to main. main is production, and branch protection lets
//      admins bypass it, so this is the only thing stopping an accidental push.
// Exit code 2 blocks the call and shows stderr to Claude. Anything unparseable
// is allowed through: the guard should never break unrelated commands.
//
// It's a safety net, not a shell parser. It errs towards blocking: a false
// block costs a rephrase (or the Write tool), a miss costs a production
// incident. Test cases: run a JSON {"tool_input":{"command":"..."}} through it.
import { execSync } from "node:child_process";

let input = "";
for await (const chunk of process.stdin) input += chunk;

let command = "";
let cwd = process.cwd();
try {
  const data = JSON.parse(input);
  command = String(data.tool_input?.command ?? "");
  if (data.cwd) cwd = data.cwd;
} catch {
  process.exit(0);
}

function block(reason) {
  process.stderr.write(`Blocked by .claude/hooks/guard.mjs: ${reason}\n`);
  process.exit(2);
}

// Split a command line into simple commands on ; & && || | and newlines,
// ignoring separators inside quotes. A single quote also ends at a newline,
// so an apostrophe in a heredoc body ("don't") can't hide the lines after it.
function splitCommands(line) {
  const out = [];
  let cur = "";
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote || (quote === "'" && ch === "\n")) quote = "";
      cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ";" || ch === "&" || ch === "|" || ch === "\n") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

const unquote = (s) => s.replace(/^["']|["']$/g, "");
const quotedStrings = (s) => [...s.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);

// Prefixes that run the rest of the line as a command.
const PREFIX =
  /^(?:\w+=\S*\s+|(?:time|nohup|exec|env|command)\s+|railway\s+run\s+(?:-{1,2}\S+(?:\s+(?!npm\b|npx\b|tsx\b|node\b)[^-\s]\S*)?\s+)*|npx\s+(?=tsx\b|npm\b|node\b))/;
// Commands whose quoted arguments are themselves command lines.
const WRAPPER = /^(?:bash|sh|zsh|pwsh|powershell(?:\.exe)?|cmd(?:\.exe)?|npx\s+concurrently|concurrently)\b/;

const WS = /(?:-w|--workspace)(?:=|\s+)["']?(?:@radar\/|(?:\.[\\/])?apps[\\/])(\w+)/;
const LIVE_APPS = /^(?:bot|simulator)$/;
const LIVE_DIR = /(?:^|[\\/])apps[\\/](bot|simulator)[\\/]?$/;
const APP_DIR = /(?:^|[\\/])apps[\\/](\w+)[\\/]?$/;

const BOT_MSG =
  "this starts the bot or simulator locally against the production Discord tokens in .env. Use a separate test bot token, or verify through e2e.";

function check(line, dir) {
  for (let seg of splitCommands(line)) {
    const cd = seg.match(/^(?:cd|Set-Location|pushd)\s+(\S+)/i);
    if (cd) {
      dir = unquote(cd[1]);
      continue;
    }
    for (let prev = ""; prev !== seg; ) {
      prev = seg;
      seg = seg.replace(PREFIX, "");
    }

    if (WRAPPER.test(seg)) {
      for (const inner of quotedStrings(seg)) check(inner, dir);
      continue;
    }

    // npm: dev or start of a workspace, or from inside an app folder.
    if (/^npm(?:\.cmd)?\s/.test(seg) && /\b(?:run(?:-script)?\s+(?:dev|start)|start)\b/.test(seg)) {
      const ws = seg.match(WS);
      if (ws) {
        if (LIVE_APPS.test(ws[1])) block(BOT_MSG);
      } else if (LIVE_DIR.test(dir)) {
        block(BOT_MSG);
      } else if (!APP_DIR.test(dir) && /\brun\s+dev\b/.test(seg)) {
        block("root `npm run dev` starts the bot and simulator with production tokens. Run `npm run dev -w @radar/api` and `npm run dev -w @radar/web` instead.");
      }
    }

    // Running the entry point directly.
    if (/^(?:tsx|node)\s/.test(seg)) {
      if (/apps[\\/](?:bot|simulator)[\\/]src[\\/]/.test(seg)) block(BOT_MSG);
      if (LIVE_DIR.test(dir) && /\bsrc[\\/]/.test(seg)) block(BOT_MSG);
    }

    // git push to main, however it's spelled.
    const push = seg.match(/^git(?:\s+-[Cc]\s+\S+|\s+-c\s+\S+)*\s+push\b(.*)$/);
    if (push) {
      const words = push[1].trim().split(/\s+/).filter(Boolean).map(unquote);
      if (words.includes("--all") || words.includes("--mirror")) block("--all/--mirror pushes main, which deploys to production.");
      const args = words.filter((a) => !a.startsWith("-"));
      const refspecs = args.slice(1).map((r) => r.replace(/^\+/, ""));
      if (refspecs.some((r) => /(?:^|:)(?:refs\/heads\/)?main$/.test(r))) {
        block("pushing to main deploys to production. Push a branch and open a PR.");
      }
      if (refspecs.length === 0) {
        let branch = "";
        try {
          branch = execSync("git rev-parse --abbrev-ref HEAD", { cwd, encoding: "utf8" }).trim();
        } catch {}
        if (branch === "main") block("you're on main, so this push deploys to production. Create a branch and open a PR.");
      }
    }
  }
}

check(command, "");
process.exit(0);
