// Code reference chip for /docs (see docs-plugin.ts). Opens the resolved line
// on GitHub at the commit the site was built from, or in dev in VS Code or
// Cursor; the copy button gives "path:line" for a terminal. The target is a
// per-browser preference.
import type { CodeRef as Ref } from "virtual:docs";
import { meta } from "virtual:docs";
import { useState, useSyncExternalStore } from "react";
import { cx } from "../components/ui";

export type Target = "github" | "vscode" | "cursor";
const STORAGE_KEY = "docs-ref-target";
const EVENT = "docs-ref-target-change";
const TARGETS: { id: Target; label: string }[] = meta.dev
  ? [
      { id: "vscode", label: "VS Code" },
      { id: "cursor", label: "Cursor" },
      { id: "github", label: "GitHub" },
    ]
  : [{ id: "github", label: "GitHub" }];

function readTarget(): Target {
  try {
    const v = localStorage.getItem(STORAGE_KEY) as Target | null;
    if (v && TARGETS.some((t) => t.id === v)) return v;
  } catch {
    // storage unavailable
  }
  return TARGETS[0]!.id;
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useTarget(): [Target, (t: Target) => void] {
  const target = useSyncExternalStore(subscribe, readTarget, () => TARGETS[0]!.id);
  const set = (t: Target) => {
    try {
      localStorage.setItem(STORAGE_KEY, t);
    } catch {
      // preference just won't persist
    }
    window.dispatchEvent(new Event(EVENT));
  };
  return [target, set];
}

export function TargetToggle() {
  const [target, setTarget] = useTarget();
  if (TARGETS.length < 2) return null;
  return (
    <div className="inline-flex items-center gap-1 rounded-lg p-0.5 text-xs ring-1 ring-ink-800">
      <span className="px-1.5 text-ink-500">Open refs in</span>
      {TARGETS.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => setTarget(t.id)}
          className={cx("rounded-md px-2 py-1 font-medium", target === t.id ? "bg-brand text-ink-950" : "text-ink-500 hover:text-ink-100")}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function refHref(r: Ref, target: Target): string {
  if (target === "github" || !meta.codeRoot) return `${meta.repoUrl}/blob/${meta.sha}/${r.relPath}#L${r.line}`;
  return `${target}://file/${meta.codeRoot}/${r.relPath}:${r.line}:1`;
}

export function CodeRef({ r }: { r: Ref }) {
  const [target] = useTarget();
  const [copied, setCopied] = useState(false);
  const loc = `${r.relPath}${r.line ? `:${r.line}` : ""}`;

  if (r.line === null) {
    return (
      <span
        title={`Unresolved: ${r.relPath}${r.needle ? ` — "${r.needle}" not found` : " — file not found"}`}
        data-unresolved
        className="not-prose inline-flex items-center gap-1 rounded bg-red-500/10 px-1.5 py-0.5 align-baseline font-mono text-[0.8em] text-red-300 ring-1 ring-red-500/50"
      >
        ⚠ {r.label}
      </span>
    );
  }

  return (
    <span className="not-prose inline-flex items-baseline gap-0.5 align-baseline">
      <a
        href={refHref(r, target)}
        target={target === "github" ? "_blank" : undefined}
        rel="noreferrer"
        data-coderef
        title={`${loc}${r.needle ? `\nmatched: ${r.needle}` : ""}`}
        className="inline-flex items-center gap-1 break-all rounded bg-ink-850 px-1.5 py-0.5 font-mono text-[0.8em] text-ink-100 no-underline ring-1 ring-ink-700 hover:bg-brand/10 hover:ring-brand/60"
      >
        <span className="text-brand">⌘</span>
        {r.label}
        <span className="text-ink-500">:{r.line}</span>
      </a>
      <button
        type="button"
        title={`Copy ${loc}`}
        onClick={() => {
          void navigator.clipboard?.writeText(loc).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
        className="rounded px-0.5 text-[0.75em] text-ink-500 hover:text-ink-100"
      >
        {copied ? "✓" : "⧉"}
      </button>
    </span>
  );
}
