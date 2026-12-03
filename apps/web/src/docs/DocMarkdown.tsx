// Doc body: GFM markdown, highlight.js for fenced code, ```sequence diagrams
// and live code-ref chips.
import hljs from "highlight.js/lib/common";
import type { CodeRef as Ref } from "virtual:docs";
import { useEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeRef } from "./CodeRef";
import { SequenceDiagram } from "./SequenceDiagram";

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

// Same de-duplication as docs-plugin.ts, so the "On this page" links land:
// repeated headings ("Fixes and improvements" on every daily changelog entry) get
// -1, -2, ... like GitHub. Assigned on the HTML tree, in document order.
type HastNode = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] };

function hastText(n: HastNode): string {
  if (n.type === "text") return n.value ?? "";
  // Code-ref chips render without their label text, and docs-plugin.ts drops [[ ]] from heading text.
  if (n.tagName === "a" && String(n.properties?.href ?? "").startsWith("coderef:")) return "";
  return (n.children ?? []).map(hastText).join("");
}

function rehypeHeadingIds() {
  return (tree: HastNode) => {
    const seen = new Set<string>();
    const walk = (n: HastNode) => {
      if (n.type === "element" && (n.tagName === "h2" || n.tagName === "h3")) {
        const base = slugifyHeading(hastText(n));
        let id = base;
        for (let i = 1; seen.has(id); i++) id = `${base}-${i}`;
        seen.add(id);
        n.properties = { ...n.properties, id };
      }
      n.children?.forEach(walk);
    };
    walk(tree);
  };
}

function textOf(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "object" && "props" in node) return textOf((node as { props: { children?: ReactNode } }).props.children);
  return "";
}

/**
 * A table with a filter box (pages with `searchable: true`). Filtering hides
 * non-matching rows by their text, so code-ref labels and paths match too.
 * Press "/" anywhere on the page to jump to the box.
 */
function SearchableTable({ children }: { children: ReactNode }) {
  const [q, setQ] = useState("");
  const [shown, setShown] = useState<number | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const rows = [...(tableRef.current?.querySelectorAll("tbody tr") ?? [])] as HTMLElement[];
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    let n = 0;
    for (const r of rows) {
      const text = (r.textContent ?? "").toLowerCase() + " " + [...r.querySelectorAll("a")].map((a) => a.title.toLowerCase()).join(" ");
      const hit = terms.every((t) => text.includes(t));
      r.style.display = hit ? "" : "none";
      if (hit) n++;
    }
    setShown(terms.length ? n : null);
  }, [q]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="not-prose my-5">
      <div className="sticky top-14 z-10 flex items-center gap-2 bg-ink-950 py-2">
        <input
          ref={inputRef}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter — e.g. replay, scam, linear webhook, risk   ( / to focus )"
          aria-label="Filter table"
          className="w-full rounded-md bg-ink-850 px-3 py-2 text-sm ring-1 ring-ink-700 placeholder:text-ink-500 focus:outline-none focus:ring-brand/60"
        />
        {shown !== null && <span className="shrink-0 text-xs text-ink-500">{shown} match{shown === 1 ? "" : "es"}</span>}
      </div>
      <div className="overflow-x-auto rounded-lg ring-1 ring-ink-800">
        <table ref={tableRef} className={TABLE_CLASS}>
          {children}
        </table>
      </div>
    </div>
  );
}

// Code-ref chips stay on one line inside tables (wide tables scroll sideways)
// instead of wrapping a character at a time in a narrow column.
const TABLE_CLASS =
  "w-full border-collapse text-sm [&_[data-coderef]]:whitespace-nowrap [&_[data-coderef]]:break-normal [&_td]:border-t [&_td]:border-ink-800 [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_th]:bg-ink-850 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold [&_code]:rounded [&_code]:bg-ink-850 [&_code]:px-1 [&_code]:text-[0.9em]";

export function DocMarkdown({ markdown, refs, onNavigate, searchable = false }: { markdown: string; refs: Ref[]; onNavigate: (href: string) => void; searchable?: boolean }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeHeadingIds]}
      // Content is ours (repo markdown), and "coderef:N" must survive the default transform.
      urlTransform={(url) => url}
      components={{
        a: ({ href, children }) => {
          if (href?.startsWith("coderef:")) {
            const r = refs[Number(href.slice("coderef:".length))];
            return r ? <CodeRef r={r} /> : <span>{children}</span>;
          }
          if (href?.startsWith("/docs")) {
            return (
              <a
                href={href}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate(href);
                }}
              >
                {children}
              </a>
            );
          }
          return (
            <a href={href} target={href?.startsWith("#") ? undefined : "_blank"} rel="noreferrer">
              {children}
            </a>
          );
        },
        h2: ({ id, children }) => (
          <h2 id={id} className="scroll-mt-20">
            {children}
          </h2>
        ),
        h3: ({ id, children }) => (
          <h3 id={id} className="scroll-mt-20">
            {children}
          </h3>
        ),
        code: ({ className, children }) => {
          const lang = /language-([\w-]+)/.exec(className ?? "")?.[1];
          if (!lang) return <code className={className}>{children}</code>;
          const src = textOf(children).replace(/\n$/, "");
          let html: string;
          try {
            html = hljs.getLanguage(lang) ? hljs.highlight(src, { language: lang }).value : hljs.highlightAuto(src).value;
          } catch {
            html = src.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
          }
          return <code className={`hljs ${className ?? ""}`} dangerouslySetInnerHTML={{ __html: html }} />;
        },
        pre: ({ children }) => {
          const child = Array.isArray(children) ? children[0] : children;
          const cls = (child as { props?: { className?: string } } | null)?.props?.className ?? "";
          if (cls.includes("language-sequence")) return <SequenceDiagram source={textOf(child as ReactNode)} />;
          return (
            <pre className="not-prose my-5 overflow-x-auto rounded-lg bg-[#0d1117] p-4 text-[13px] leading-relaxed text-[#e6edf3] ring-1 ring-ink-800">
              {children}
            </pre>
          );
        },
        table: ({ children }) =>
          searchable ? (
            <SearchableTable>{children}</SearchableTable>
          ) : (
            <div className="not-prose my-5 overflow-x-auto rounded-lg ring-1 ring-ink-800">
              <table className={TABLE_CLASS}>{children}</table>
            </div>
          ),
        blockquote: ({ children }) => (
          <blockquote className="not-prose my-5 rounded-lg border-l-4 border-brand bg-brand/5 px-4 py-3 text-[0.95em] text-ink-300 [&_p]:my-1 [&_strong]:text-ink-100">
            {children}
          </blockquote>
        ),
      }}
    >
      {markdown}
    </ReactMarkdown>
  );
}
