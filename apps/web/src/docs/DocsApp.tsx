// In-app engineering docs at /docs and /docs/<slug>. Content and resolved code
// refs come from the build (docs-plugin.ts); this is a tiny client-side router
// on top. Loaded lazily, so the dashboard bundle doesn't carry it.
import "highlight.js/styles/github-dark.min.css";
import { docs, meta } from "virtual:docs";
import { useEffect, useState } from "react";
import { cx } from "../components/ui";
import { TargetToggle } from "./CodeRef";
import { DocMarkdown } from "./DocMarkdown";

function usePath(): [string, (to: string) => void] {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const onPop = () => setPath(location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const navigate = (to: string) => {
    const [p, hash] = to.split("#");
    if (p && p !== location.pathname) {
      history.pushState(null, "", to);
      setPath(p);
      if (!hash) window.scrollTo(0, 0);
    }
    if (hash) requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView());
  };
  return [path, navigate];
}

function Link({ to, navigate, className, children }: { to: string; navigate: (to: string) => void; className?: string; children: React.ReactNode }) {
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

function Header() {
  return (
    <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-ink-800 bg-ink-900/95 px-4 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] backdrop-blur">
      <a href="/" className="flex items-center gap-2">
        <span className="text-lg">📡</span>
        <span className="font-semibold tracking-tight">Sturt's Station</span>
      </a>
      <span className="text-ink-500">/</span>
      <span className="text-sm text-ink-300">Docs</span>
      <div className="flex-1" />
      <a href="/" className="rounded-md px-2.5 py-1.5 text-xs font-medium text-ink-300 ring-1 ring-ink-700 hover:text-ink-100">
        ← Dashboard
      </a>
    </header>
  );
}

function Index({ navigate }: { navigate: (to: string) => void }) {
  const total = docs.reduce((n, d) => n + d.minutes, 0);
  const refs = docs.reduce((n, d) => n + d.refs.length, 0);
  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-8 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Engineering docs</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-300">
            Architecture, design decisions and known issues for each part of Sturt's Station. All {refs} code references were resolved against{" "}
            <a className="font-mono text-brand hover:underline" href={`${meta.repoUrl}/commit/${meta.sha}`} target="_blank" rel="noreferrer">
              {meta.sha.slice(0, 7)}
            </a>{" "}
            when this site was built, and open at that exact line. About {total} minutes end to end.
          </p>
        </div>
        <TargetToggle />
      </div>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {docs.map((d) => (
          <Link
            key={d.slug}
            to={`/docs/${d.slug}`}
            navigate={navigate}
            className={`flex flex-col gap-2 rounded-xl bg-ink-900 p-5 ring-1 transition hover:ring-brand/60 ${d.order < 0 ? "ring-brand/40 sm:col-span-2" : "ring-ink-800"}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{d.title}</span>
              <span className="shrink-0 text-xs text-ink-500">{d.minutes} min</span>
            </div>
            <p className="text-sm text-ink-300">{d.summary}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}

function Page({ slug, navigate }: { slug: string; navigate: (to: string) => void }) {
  const idx = docs.findIndex((d) => d.slug === slug);
  const doc = docs[idx];
  useEffect(() => {
    document.title = doc ? `${doc.title} · Sturt's Station docs` : "Sturt's Station docs";
    if (location.hash) requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
  }, [doc]);
  if (!doc) {
    return (
      <div className="p-10 text-center text-ink-300">
        No doc called "{slug}".{" "}
        <Link to="/docs" navigate={navigate} className="text-brand hover:underline">
          All docs
        </Link>
      </div>
    );
  }
  const prev = docs[idx - 1];
  const next = docs[idx + 1];
  const unresolved = doc.refs.filter((r) => r.line === null);

  return (
    <div className="mx-auto flex w-full max-w-7xl gap-10 px-4 pb-20 pt-6 sm:px-8">
      <aside className="sticky top-16 hidden h-[calc(100vh-5rem)] w-60 shrink-0 overflow-y-auto xl:block">
        <Link to="/docs" navigate={navigate} className="mb-4 block text-xs text-ink-500 hover:text-ink-100">
          ← All docs
        </Link>
        <nav className="flex flex-col gap-1 text-sm">
          {docs.map((d) => (
            <div key={d.slug}>
              <Link to={`/docs/${d.slug}`} navigate={navigate} className={d.slug === slug ? "font-semibold text-ink-100" : "text-ink-500 hover:text-ink-100"}>
                {d.title}
              </Link>
              {d.slug === slug && (
                <div className="mb-2 mt-1 flex flex-col gap-1.5 border-l border-ink-800 pl-3">
                  {doc.headings.map((h) => (
                    <a key={h.id} href={`#${h.id}`} className={cx("text-xs text-ink-500 hover:text-ink-100", h.depth === 3 && "pl-3")}>
                      {h.text}
                    </a>
                  ))}
                </div>
              )}
            </div>
          ))}
        </nav>
      </aside>

      <article className="min-w-0 flex-1">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Link to="/docs" navigate={navigate} className="text-xs text-ink-500 hover:text-ink-100 xl:hidden">
            ← All docs
          </Link>
          <span className="flex items-center gap-3 text-xs text-ink-500">
            <span>{doc.minutes} min read</span>
            <span>{doc.refs.length} code refs</span>
          </span>
          <TargetToggle />
        </div>

        {doc.headings.length > 0 && (
          <details className="mb-6 rounded-lg bg-ink-900 px-4 py-2 text-sm ring-1 ring-ink-800 xl:hidden">
            <summary className="cursor-pointer text-ink-300">On this page</summary>
            <div className="mt-2 flex flex-col gap-1.5 pb-1">
              {doc.headings.map((h) => (
                <a key={h.id} href={`#${h.id}`} className={cx("text-ink-500 hover:text-ink-100", h.depth === 3 && "pl-3 text-xs")}>
                  {h.text}
                </a>
              ))}
            </div>
          </details>
        )}

        {unresolved.length > 0 && (
          <div role="alert" className="mb-6 rounded-lg bg-red-500/10 p-3 text-sm ring-1 ring-red-500/50">
            <div className="font-medium text-red-300">⚠ {unresolved.length} code ref(s) no longer match the code</div>
            <ul className="mt-1 list-disc pl-6 font-mono text-xs text-red-200">
              {unresolved.map((r, i) => (
                <li key={i}>
                  {r.relPath}
                  {r.needle ? ` — "${r.needle}"` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="prose prose-invert max-w-none prose-headings:tracking-tight prose-h1:text-3xl prose-h2:mt-12 prose-h2:border-b prose-h2:border-ink-800 prose-h2:pb-2 prose-a:text-brand prose-code:rounded prose-code:bg-ink-850 prose-code:px-1 prose-code:py-0.5 prose-code:font-normal prose-code:before:content-none prose-code:after:content-none">
          <h1>{doc.title}</h1>
          <p className="lead">{doc.summary}</p>
          <DocMarkdown markdown={doc.markdown} refs={doc.refs} onNavigate={navigate} searchable={doc.searchable} />
        </div>

        <div className="mt-12 flex justify-between gap-4 border-t border-ink-800 pt-6 text-sm">
          {prev ? (
            <Link to={`/docs/${prev.slug}`} navigate={navigate} className="text-ink-500 hover:text-ink-100">
              ← {prev.title}
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link to={`/docs/${next.slug}`} navigate={navigate} className="text-right text-ink-500 hover:text-ink-100">
              {next.title} →
            </Link>
          ) : (
            <span />
          )}
        </div>
      </article>
    </div>
  );
}

export function DocsApp() {
  const [path, navigate] = usePath();
  const slug = path.replace(/^\/docs\/?/, "").replace(/\/$/, "");
  useEffect(() => {
    if (!slug) document.title = "Sturt's Station docs";
  }, [slug]);
  return (
    <div className="min-h-dvh">
      <Header />
      {slug ? <Page slug={slug} navigate={navigate} /> : <Index navigate={navigate} />}
    </div>
  );
}
