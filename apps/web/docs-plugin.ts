// Vite plugin behind the in-app engineering docs at /docs.
//
// Docs live in apps/web/content/docs/*.md with a small frontmatter block
// (title, summary, order). Code references inside them are resolved against
// the repo when the site is built (and on every change in dev), so a
// reference can't silently drift away from the code it describes:
//
//   [[apps/api/src/stream.ts#export function startHub|startHub]]
//   [[path#needle]]   label defaults to "file.ts · needle"
//   [[path]]          line 1
//
// The path is relative to the repo root. The needle is plain text and the
// FIRST line containing it wins; it can't contain "[" or "]". A reference whose
// file or needle is gone is kept with line = null: the page shows it as a red
// chip plus a banner, the build logs a warning, and e2e/docs.spec.ts fails.
//
// Refs link to GitHub at the commit being built (RAILWAY_GIT_COMMIT_SHA on
// Railway, `git rev-parse HEAD` locally), so line numbers match. In dev they
// can also open in VS Code or Cursor.
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const VIRTUAL = "virtual:docs";
const RESOLVED = "\0" + VIRTUAL;
const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(here, "../..");
const CONTENT_DIR = path.join(here, "content", "docs");
const REPO_URL = "https://github.com/jacksturt/support-radar";

export type CodeRef = { label: string; relPath: string; line: number | null; needle: string };
export type DocPage = {
  slug: string;
  title: string;
  summary: string;
  order: number;
  minutes: number;
  /** Frontmatter `searchable: true`: the page's tables get a filter box. */
  searchable: boolean;
  markdown: string; // refs rewritten to [label](coderef:N)
  refs: CodeRef[];
  headings: { depth: 2 | 3; text: string; id: string }[];
};

function parseFrontmatter(raw: string): { data: Record<string, string>; body: string } {
  const text = raw.replace(/\r\n/g, "\n");
  if (!text.startsWith("---\n")) return { data: {}, body: text };
  const end = text.indexOf("\n---\n", 4);
  if (end < 0) return { data: {}, body: text };
  const data: Record<string, string> = {};
  for (const line of text.slice(4, end).split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) data[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { data, body: text.slice(end + 5) };
}

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** GitHub-style de-duplication: a repeated heading gets -1, -2, ... so ids (and React keys) stay unique. */
export function uniqueSlug(base: string, seen: Set<string>): string {
  let id = base;
  for (let i = 1; seen.has(id); i++) id = `${base}-${i}`;
  seen.add(id);
  return id;
}

function commitSha(): string {
  if (process.env.RAILWAY_GIT_COMMIT_SHA) return process.env.RAILWAY_GIT_COMMIT_SHA;
  try {
    return execSync("git rev-parse HEAD", { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "main";
  }
}

function buildDocs(watched: Set<string>): { docs: DocPage[]; unresolved: string[] } {
  const files = new Map<string, string[] | null>();
  const read = (rel: string) => {
    if (!files.has(rel)) {
      const abs = path.join(REPO_ROOT, rel);
      watched.add(abs);
      try {
        files.set(rel, fs.readFileSync(abs, "utf8").replace(/\r\n/g, "\n").split("\n"));
      } catch {
        files.set(rel, null);
      }
    }
    return files.get(rel) ?? null;
  };
  const resolve = (spec: string): CodeRef => {
    const [target = "", labelRaw] = spec.split("|");
    const hash = target.indexOf("#");
    const relPath = (hash < 0 ? target : target.slice(0, hash)).trim();
    const needle = hash < 0 ? "" : target.slice(hash + 1).trim();
    const lines = read(relPath);
    let line: number | null = null;
    if (lines) {
      if (!needle) line = 1;
      else {
        const i = lines.findIndex((l) => l.includes(needle));
        line = i >= 0 ? i + 1 : null;
      }
    }
    const base = relPath.split("/").pop() ?? relPath;
    return { label: labelRaw?.trim() || (needle ? `${base} · ${needle}` : base), relPath, line, needle };
  };

  const unresolved: string[] = [];
  const docs = fs.existsSync(CONTENT_DIR)
    ? fs
        .readdirSync(CONTENT_DIR)
        .filter((f) => f.endsWith(".md"))
        .map((f): DocPage => {
          const slug = f.replace(/\.md$/, "");
          const { data, body } = parseFrontmatter(fs.readFileSync(path.join(CONTENT_DIR, f), "utf8"));
          const refs: CodeRef[] = [];
          // Fenced code blocks stay literal, so [[ ]] in examples isn't resolved.
          const parts = body.split(/(```[\s\S]*?```)/g);
          const markdown = parts
            .map((part) =>
              part.startsWith("```")
                ? part
                : // Inline `code` stays literal too, so the syntax can be shown in prose.
                  part
                    .split(/(`[^`\n]+`)/g)
                    .map((seg) =>
                      seg.startsWith("`")
                        ? seg
                        : seg.replace(/\[\[([^\]\n]+)\]\]/g, (_m, spec: string) => {
                            const r = resolve(spec);
                            if (r.line === null) unresolved.push(`${slug}: ${r.relPath}${r.needle ? ` — "${r.needle}"` : ""}`);
                            refs.push(r);
                            return `[${r.label.replace(/([[\]])/g, "\\$1")}](coderef:${refs.length - 1})`;
                          }),
                    )
                    .join(""),
            )
            .join("");
          const headings: DocPage["headings"] = [];
          const seenIds = new Set<string>();
          for (const part of parts) {
            if (part.startsWith("```")) continue;
            for (const m of part.matchAll(/^(##|###) (.+)$/gm)) {
              const text = m[2]!.replace(/\[\[[^\]]+\]\]/g, "").replace(/`/g, "").trim();
              headings.push({ depth: m[1] === "##" ? 2 : 3, text, id: uniqueSlug(slugifyHeading(text), seenIds) });
            }
          }
          const words = body.split(/\s+/).filter(Boolean).length;
          return {
            slug,
            title: data.title ?? slug,
            summary: data.summary ?? "",
            order: Number(data.order ?? 99),
            searchable: data.searchable === "true",
            minutes: Math.max(1, Math.round(words / 230)),
            markdown,
            refs,
            headings,
          };
        })
        .sort((a, b) => a.order - b.order)
    : [];
  return { docs, unresolved };
}

export function docsPlugin(): Plugin {
  let dev = false;
  let devServer: import("vite").ViteDevServer | null = null;
  const watched = new Set<string>();
  return {
    name: "radar-docs",
    configResolved(config) {
      dev = config.command === "serve";
    },
    resolveId(id) {
      return id === VIRTUAL ? RESOLVED : undefined;
    },
    load(id) {
      if (id !== RESOLVED) return;
      watched.clear();
      const { docs, unresolved } = buildDocs(watched);
      for (const u of unresolved) this.warn(`unresolved code ref in ${u}`);
      // Referenced files live outside apps/web, so tell the dev watcher about them.
      devServer?.watcher.add([...watched]);
      const meta = {
        sha: commitSha(),
        repoUrl: REPO_URL,
        // Absolute repo path, only meaningful (and only exposed) in dev for editor links.
        codeRoot: dev ? REPO_ROOT.replace(/\\/g, "/") : "",
        dev,
      };
      return `export const docs = ${JSON.stringify(docs)};\nexport const meta = ${JSON.stringify(meta)};`;
    },
    configureServer(server) {
      devServer = server;
      server.watcher.add(CONTENT_DIR);
      const refresh = (file: string) => {
        const abs = path.resolve(file);
        if (!abs.startsWith(CONTENT_DIR) && !watched.has(abs)) return;
        const mod = server.moduleGraph.getModuleById(RESOLVED);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("change", refresh);
      server.watcher.on("add", refresh);
    },
  };
}
