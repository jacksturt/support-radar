// /dev/checklist: the interactive QA checklist (data in checklist-data.ts).
// Pass / fail / weird marks save to this browser only. Dev tool: available
// in `vite dev`, and in a build only when VITE_DEV_TOOLS=true (see main.tsx).
import { useMemo, useState, useSyncExternalStore } from "react";
import { cx } from "../components/ui";
import { CHECKLIST, type ChecklistItem } from "./checklist-data";
import { clearChecklist, getChecklistSnapshot, subscribeToChecklist, toggleItemFlag, type ItemStatus } from "./checklist-state";

const REPO = "https://github.com/jacksturt/support-radar/blob/main";

function Toggle({ active, label, onToggle, children, activeClass }: { active: boolean; label: string; onToggle: () => void; children: React.ReactNode; activeClass: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={cx("flex size-6 shrink-0 items-center justify-center rounded text-xs font-bold ring-1 transition sm:size-5", active ? activeClass : "bg-ink-850 text-ink-500 ring-ink-700 hover:text-ink-100")}
    >
      {children}
    </button>
  );
}

const E2E_STYLE: Record<string, string> = {
  covered: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/40",
  partial: "bg-amber-500/15 text-amber-300 ring-amber-500/40",
  none: "bg-ink-850 text-ink-500 ring-ink-700",
};

function E2eNote({ note }: { note: string }) {
  // Link spec paths ("e2e/feed.spec.ts") to the file on GitHub.
  const parts = note.split(/(e2e\/[\w-]+\.spec\.ts)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^e2e\/[\w-]+\.spec\.ts$/.test(p) ? (
          <a key={i} href={`${REPO}/${p}`} target="_blank" rel="noreferrer" className="font-mono text-brand hover:underline">
            {p}
          </a>
        ) : (
          p
        ),
      )}
    </>
  );
}

function Row({ item, status, open, onToggleOpen }: { item: ChecklistItem; status: ItemStatus; open: boolean; onToggleOpen: () => void }) {
  const checked = !!status.checked;
  const stepCount = item.steps?.length ?? 0;
  const labelClass = checked ? "text-ink-500 line-through" : "text-ink-100";
  return (
    <li data-item={item.id}>
      <div className="flex items-start gap-2">
      <Toggle active={checked} label="Mark as passed" onToggle={() => toggleItemFlag(item.id, "checked")} activeClass="bg-emerald-500 text-ink-950 ring-emerald-500">
        ✓
      </Toggle>
      <Toggle active={!!status.failed} label="Mark as failed" onToggle={() => toggleItemFlag(item.id, "failed")} activeClass="bg-red-500 text-white ring-red-500">
        ✕
      </Toggle>
      <Toggle active={!!status.weird} label="Mark as weird behavior" onToggle={() => toggleItemFlag(item.id, "weird")} activeClass="bg-amber-400 text-ink-950 ring-amber-400">
        !
      </Toggle>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] text-ink-500">{item.id}</span>
              {stepCount > 0 ? (
                // The label opens the steps too: a bigger target than the button, especially on a phone.
                <button type="button" tabIndex={-1} onClick={onToggleOpen} className={cx("text-left hover:underline", labelClass)}>
                  {item.label}
                </button>
              ) : (
                <span className={labelClass}>{item.label}</span>
              )}
              {item.e2e && <span className={cx("rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ring-1", E2E_STYLE[item.e2e])}>e2e: {item.e2e}</span>}
              {item.phase === "live" && <span className="rounded-full bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-sky-300 ring-1 ring-sky-500/30">live</span>}
            </span>
            {item.detail && <p className="mt-0.5 text-xs text-ink-500">{item.detail}</p>}
            {item.e2eNote && (
              <p className="mt-0.5 text-xs text-ink-500">
                e2e: <E2eNote note={item.e2eNote} />
              </p>
            )}
          </div>
          {stepCount > 0 && (
            <button
              type="button"
              aria-label={open ? "Hide steps" : "Show steps"}
              aria-expanded={open}
              aria-controls={`${item.id}-steps`}
              onClick={onToggleOpen}
              className={cx(
                "flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium ring-1 transition",
                open ? "bg-brand/15 text-brand ring-brand/40" : "bg-ink-850 text-ink-300 ring-ink-700 hover:text-ink-100",
              )}
            >
              {open ? "Hide" : `Steps (${stepCount})`}
              <span aria-hidden className={cx("inline-block transition-transform", open && "rotate-180")}>
                ⌄
              </span>
            </button>
          )}
        </div>
      </div>
      </div>
      {/* Full row width, not just the label column, so long URLs and commands stay readable on a phone. */}
      {open && (
        <ol
          id={`${item.id}-steps`}
          className="mt-2 list-decimal space-y-1.5 rounded-md bg-ink-900 py-2.5 pl-8 pr-3 text-[13px] leading-relaxed text-ink-200 ring-1 ring-ink-800 [overflow-wrap:anywhere] sm:ml-[5.25rem] sm:text-xs"
        >
          {item.steps!.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      )}
    </li>
  );
}

function Bar({ label, pct, children }: { label: React.ReactNode; pct: number; children?: React.ReactNode }) {
  return (
    <div className="min-w-[12rem] flex-1">
      <div className="flex items-center justify-between text-xs text-ink-500">
        <span>
          {label}
          {children}
        </span>
        <span>{pct}%</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded bg-ink-800">
        <div className="h-full rounded bg-brand transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

const selectClass = "rounded-md bg-ink-850 px-2 py-1.5 text-xs text-ink-100 ring-1 ring-ink-700 focus:outline-none focus:ring-brand/60";

/** "untested" means no pass, fail or weird mark yet; the others match that mark. */
function matchesResult(s: { checked?: boolean; failed?: boolean; weird?: boolean } | undefined, result: string): boolean {
  if (result === "all") return true;
  if (result === "untested") return !s?.checked && !s?.failed && !s?.weird;
  return !!s?.[result as "checked" | "failed" | "weird"];
}

export function ChecklistApp() {
  const status = useSyncExternalStore(subscribeToChecklist, getChecklistSnapshot, getChecklistSnapshot);
  const [section, setSection] = useState("all");
  const [phase, setPhase] = useState("all");
  const [e2e, setE2e] = useState("all");
  const [search, setSearch] = useState("");
  const [result, setResult] = useState("all");
  // Which items have their steps open. Not saved: a reload starts collapsed.
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set());
  const toggleOpen = (id: string) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const q = search.trim().toLowerCase();
  // The search covers what's in the steps too, so "Mark resolved" finds every item that clicks it.
  const matchesSearch = (i: ChecklistItem) => !q || [i.id, i.label, i.detail ?? "", ...(i.steps ?? [])].some((t) => t.toLowerCase().includes(q));
  const sections = useMemo(
    () =>
      CHECKLIST.filter((s) => section === "all" || s.key === section)
        .map((s) => ({
          ...s,
          items: s.items
            .filter((i) => phase === "all" || i.phase === phase)
            .filter((i) => e2e === "all" || i.e2e === e2e)
            .filter(matchesSearch)
            .filter((i) => matchesResult(status[i.id], result)),
        }))
        .filter((s) => s.items.length > 0),
    [section, phase, e2e, q, result, status],
  );

  const visibleIds = sections.flatMap((s) => s.items.map((i) => i.id));
  const allVisibleOpen = visibleIds.length > 0 && visibleIds.every((id) => openIds.has(id));

  const all = CHECKLIST.flatMap((s) => s.items);
  const passed = all.filter((i) => status[i.id]?.checked).length;
  const failed = all.filter((i) => status[i.id]?.failed).length;
  const weird = all.filter((i) => status[i.id]?.weird).length;
  const pct = all.length ? Math.round((passed / all.length) * 100) : 0;
  // e2e is only tracked for dashboard items (see checklist-data.ts).
  const tracked = all.filter((i) => i.phase === "dashboard");
  const covered = tracked.filter((i) => i.e2e === "covered").length;
  const partial = tracked.filter((i) => i.e2e === "partial").length;
  const e2ePct = tracked.length ? Math.round(((covered + partial * 0.5) / tracked.length) * 100) : 0;

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-ink-800 bg-ink-900/95 px-4 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] backdrop-blur">
        <a href="/" className="flex items-center gap-2">
          <span className="text-lg">📡</span>
          <span className="font-semibold tracking-tight">Sturt's Station</span>
        </a>
        <span className="text-ink-500">/</span>
        <span className="text-sm text-ink-300">QA checklist</span>
        <div className="flex-1" />
        <a href="/docs/contributing" className="hidden rounded-md px-2.5 py-1.5 text-xs font-medium text-ink-300 ring-1 ring-ink-700 hover:text-ink-100 sm:inline">
          📖 Docs
        </a>
        <a href="/" className="rounded-md px-2.5 py-1.5 text-xs font-medium text-ink-300 ring-1 ring-ink-700 hover:text-ink-100">
          ← Dashboard
        </a>
      </header>

      <div className="mx-auto max-w-3xl px-4 pb-24 pt-6 text-sm sm:px-8">
        <h1 className="text-xl font-semibold">QA checklist</h1>
        <p className="mt-1 text-ink-300">
          Every feature, with how to test it: click an item (or its <span className="text-ink-100">Steps</span> button) to open numbered steps with the exact buttons to press and what you should see. Marks save to this browser only; nothing here is shared or synced. Extend{" "}
          <a className="font-mono text-brand hover:underline" href={`${REPO}/apps/web/src/checklist/checklist-data.ts`} target="_blank" rel="noreferrer">
            checklist-data.ts
          </a>{" "}
          whenever you ship a feature; this list is also where new{" "}
          <a className="font-mono text-brand hover:underline" href={`${REPO}/e2e/README.md`} target="_blank" rel="noreferrer">
            e2e/
          </a>{" "}
          specs get pulled from. <span className="text-sky-300">Live</span> items need real Discord, Claude, Linear or Railway; the rest work against any dashboard, including seeded local data.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-ink-500">
          <span className="flex items-center gap-1.5">
            <span className="flex size-4 items-center justify-center rounded bg-emerald-500 text-[10px] font-bold text-ink-950">✓</span> pass
          </span>
          <span className="flex items-center gap-1.5">
            <span className="flex size-4 items-center justify-center rounded bg-red-500 text-[10px] font-bold text-white">✕</span> fail
          </span>
          <span className="flex items-center gap-1.5">
            <span className="flex size-4 items-center justify-center rounded bg-amber-400 text-[10px] font-bold text-ink-950">!</span> weird behavior
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Bar label={`${passed} / ${all.length} passed`} pct={pct}>
            {failed > 0 && <span className="text-red-300"> · {failed} failed</span>}
            {weird > 0 && <span className="text-amber-300"> · {weird} weird</span>}
          </Bar>
          <Bar label={`${covered + partial} / ${tracked.length} dashboard items with e2e`} pct={e2ePct}>
            {partial > 0 && <span className="text-amber-300"> ({partial} partial)</span>}
          </Bar>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select aria-label="Phase" value={phase} onChange={(e) => setPhase(e.target.value)} className={selectClass}>
            <option value="all">All phases</option>
            <option value="dashboard">Dashboard only</option>
            <option value="live">Live systems</option>
          </select>
          <select aria-label="e2e coverage" value={e2e} onChange={(e) => setE2e(e.target.value)} className={selectClass}>
            <option value="all">All e2e</option>
            <option value="covered">e2e: covered</option>
            <option value="partial">e2e: partial</option>
            <option value="none">e2e: none</option>
          </select>
          <select aria-label="Result" value={result} onChange={(e) => setResult(e.target.value)} className={selectClass}>
            <option value="all">All results</option>
            <option value="untested">Untested</option>
            <option value="checked">Passed</option>
            <option value="failed">Failed</option>
            <option value="weird">Weird</option>
          </select>
          <select aria-label="Section" value={section} onChange={(e) => setSection(e.target.value)} className={selectClass}>
            <option value="all">All sections</option>
            {CHECKLIST.map((s) => (
              <option key={s.key} value={s.key}>
                {s.title}
              </option>
            ))}
          </select>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter items…"
            className="w-full min-w-0 rounded-md bg-ink-850 px-2.5 py-1.5 text-xs ring-1 ring-ink-700 placeholder:text-ink-500 focus:outline-none focus:ring-brand/60 sm:w-48 sm:flex-none"
          />
          <button
            type="button"
            onClick={() => setOpenIds(allVisibleOpen ? new Set() : new Set(visibleIds))}
            className="rounded-md px-2.5 py-1.5 text-xs text-ink-300 ring-1 ring-ink-700 hover:text-ink-100"
          >
            {allVisibleOpen ? "Collapse all steps" : "Expand all steps"}
          </button>
          <button
            type="button"
            onClick={() => {
              if (confirm("Clear every pass / fail / weird mark in this browser?")) clearChecklist();
            }}
            className="rounded-md px-2.5 py-1.5 text-xs text-ink-300 ring-1 ring-ink-700 hover:text-ink-100"
          >
            Clear all
          </button>
        </div>

        {sections.length === 0 && <p className="mt-8 text-ink-500">No items match.</p>}

        {sections.map((s) => {
          const done = s.items.filter((i) => status[i.id]?.checked).length;
          return (
            <section key={s.key} className="mt-8">
              <h2 className="border-b border-ink-800 pb-1 text-base font-semibold">
                {s.title}{" "}
                <span className="font-normal text-ink-500">
                  ({done}/{s.items.length})
                </span>
              </h2>
              <ul className="mt-3 space-y-3">
                {s.items.map((item) => (
                  <Row key={item.id} item={item} status={status[item.id] ?? {}} open={openIds.has(item.id)} onToggleOpen={() => toggleOpen(item.id)} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
