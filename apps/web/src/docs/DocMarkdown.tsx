// Doc body: GFM markdown, highlight.js for fenced code, ```sequence diagrams
// and live code-ref chips.
import hljs from "highlight.js/lib/common";
import type { CodeRef as Ref } from "virtual:docs";
import type { ReactNode } from "react";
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

function textOf(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "object" && "props" in node) return textOf((node as { props: { children?: ReactNode } }).props.children);
  return "";
}

export function DocMarkdown({ markdown, refs, onNavigate }: { markdown: string; refs: Ref[]; onNavigate: (href: string) => void }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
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
        h2: ({ children }) => (
          <h2 id={slugifyHeading(textOf(children))} className="scroll-mt-20">
            {children}
          </h2>
        ),
        h3: ({ children }) => (
          <h3 id={slugifyHeading(textOf(children))} className="scroll-mt-20">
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
        table: ({ children }) => (
          <div className="not-prose my-5 overflow-x-auto rounded-lg ring-1 ring-ink-800">
            <table className="w-full border-collapse text-sm [&_td]:border-t [&_td]:border-ink-800 [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_th]:bg-ink-850 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold [&_code]:rounded [&_code]:bg-ink-850 [&_code]:px-1 [&_code]:text-[0.9em]">
              {children}
            </table>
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
