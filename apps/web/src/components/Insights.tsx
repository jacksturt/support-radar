// Helpers (the positive half of Bad actors) and Trends (repeat issues over
// weeks). Both are computed on read by the API; they refetch when tickets
// change (`version`) and every minute.
import type { HelperDTO, IopsDTO, ModActionDTO, TrendDTO } from "@radar/shared/dto";
import { HELPER_HALF_LIFE_DAYS, HELPER_MIN_CORRECT, HELPER_THRESHOLD, RECURRING_WINDOW_DAYS } from "@radar/shared/taxonomy";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Avatar, Button, cx, Empty, timeAgo, useTick } from "./ui";

function useLive<T>(path: string, version: number): [T | null, () => void] {
  const [data, setData] = useState<T | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () => api<T>(path).then((d) => live && setData(d)).catch(() => {});
    const debounce = setTimeout(load, nonce ? 0 : 800);
    const poll = setInterval(load, 60_000);
    return () => {
      live = false;
      clearTimeout(debounce);
      clearInterval(poll);
    };
  }, [path, version, nonce]);
  return [data, () => setNonce((n) => n + 1)];
}

// ---------------------------------------------------------------------------

export function Helpers({
  version,
  actions,
  isAdmin,
  onOpen,
  onError,
}: {
  version: number;
  /** Live moderator actions, so a role grant updates without a refetch. */
  actions: ModActionDTO[];
  isAdmin: boolean;
  onOpen: (authorId: string) => void;
  onError: (m: string) => void;
}) {
  const [helpers] = useLive<HelperDTO[]>("/api/authors/helpers", version);
  const [sending, setSending] = useState<Set<string>>(new Set());
  if (!helpers) return <Empty>Loading…</Empty>;
  if (!helpers.length) return <Empty>No checked community answers yet. Helpers appear when someone&apos;s answers are graded correct.</Empty>;

  const grant = (id: string) => {
    setSending((s) => new Set(s).add(id));
    const done = () => setSending((s) => new Set([...s].filter((x) => x !== id)));
    api(`/api/authors/${id}/helper-role`, { method: "POST", admin: true })
      .then(done)
      .catch((e) => {
        done();
        onError(e.message);
      });
  };
  const latestGrant = (h: HelperDTO) =>
    actions.filter((a) => a.type === "grant_role" && a.targetAuthorId === h.author.id).sort((a, b) => b.id - a.id)[0] ?? h.roleAction;

  return (
    <div>
      <p className="px-3 pt-2 text-[11px] text-ink-500">
        Members whose answers the checker graded right. ✅ +1, ◐ +½, ⚠️ −1, halving every {HELPER_HALF_LIFE_DAYS} days. At {HELPER_THRESHOLD}+ with {HELPER_MIN_CORRECT}+
        correct, they&apos;re suggested for the Helper role. A moderator decides; it&apos;s never automatic.
      </p>
      {helpers.map((h) => (
        <div key={h.author.id} className={cx("border-b border-ink-800/70 px-3 py-3", h.suggested && "bg-teal-500/5")}>
          <button
            className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-ink-800/60"
            onClick={() => onOpen(h.author.id)}
            title="Open profile: their checked answers and message history"
          >
            <Avatar author={h.author} size={28} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium">{h.author.displayName}</span>
                {h.suggested && <span className="shrink-0 text-[10px] font-semibold text-teal-300">⭐ SUGGESTED HELPER</span>}
              </div>
              <div className="mt-0.5 text-[11px] text-ink-500">
                ✅ {h.correct} · ◐ {h.partial} · ⚠️ {h.incorrect} · last answer {timeAgo(h.lastAnswerAt)}
              </div>
            </div>
            <span className="w-10 text-right text-xs tabular-nums text-ink-300" title="Helpfulness score">
              {h.score.toFixed(1)}
            </span>
            <span className="text-ink-500" aria-hidden>
              ›
            </span>
          </button>
          <div className="mt-2 flex justify-end">
            <HelperRoleControl action={latestGrant(h)} suggested={h.suggested} sending={sending.has(h.author.id)} isAdmin={isAdmin} onGrant={() => grant(h.author.id)} />
          </div>
        </div>
      ))}
    </div>
  );
}

function HelperRoleControl({ action, suggested, sending, isAdmin, onGrant }: { action: ModActionDTO | null | undefined; suggested: boolean; sending: boolean; isAdmin: boolean; onGrant: () => void }) {
  if (action?.status === "done")
    return (
      <span className="rounded-md bg-teal-500/10 px-2 py-1 text-xs font-medium text-teal-200 ring-1 ring-teal-500/30" title={action.result ?? undefined}>
        ⭐ Helper role granted
      </span>
    );
  const pending = sending || action?.status === "pending" || action?.status === "running";
  const failed = !pending && action?.status === "failed";
  return (
    <span className="flex items-center gap-2">
      {failed && (
        <span className="max-w-[14rem] truncate text-[11px] text-rose-300" title={action?.result ?? undefined}>
          Failed: {action?.result}
        </span>
      )}
      <Button
        variant={suggested ? "primary" : "ghost"}
        className="!py-1"
        disabled={!isAdmin || pending}
        title={isAdmin ? "Give this member the Helper role in Discord" : "Admin token required"}
        onClick={onGrant}
      >
        {pending ? "Granting…" : failed ? "Retry" : "⭐ Grant Helper role"}
      </Button>
    </span>
  );
}

// ---------------------------------------------------------------------------

export function Trends({ version, isAdmin, onOpenTicket, onError }: { version: number; isAdmin: boolean; onOpenTicket: (id: number) => void; onError: (m: string) => void }) {
  useTick(60_000);
  const [trends, reload] = useLive<TrendDTO[]>("/api/trends", version);
  const [iops] = useLive<IopsDTO>("/api/iops", version);
  if (!trends) return <Empty>Loading…</Empty>;
  return (
    <div>
      {iops && <IopsCard m={iops} />}
      {!trends.length && <Empty>No tickets in the last 8 weeks.</Empty>}
      <p className="px-3 pt-2 text-[11px] text-ink-500">
        The same problem coming back week after week needs a permanent fix (docs, an automation, a product change), not more replies. Tickets per category over the
        last {RECURRING_WINDOW_DAYS} days, against a threshold per category.
      </p>
      {trends.map((t) => (
        <TrendCard key={t.category} t={t} isAdmin={isAdmin} onOpenTicket={onOpenTicket} onSaved={reload} onError={onError} />
      ))}
    </div>
  );
}

const pct = (n: number | null) => (n == null ? "–" : `${Math.round(n * 100)}%`);
const minutes = (n: number | null) => (n == null ? "–" : n < 90 ? `${n}m` : n < 60 * 36 ? `${Math.round(n / 60)}h` : `${Math.round(n / 1440)}d`);

/**
 * "IOPS between human interactions" as five numbers: how fast and how often
 * people get a human answer, and how much support work fixes removed.
 */
function IopsCard({ m }: { m: IopsDTO }) {
  const tiles: { label: string; value: string; hint: string; tone?: "good" | "warn" }[] = [
    {
      label: "first human reply",
      value: minutes(m.medianFirstReplyMinutes),
      hint: "Median time from a ticket opening to a linked community answer or a staff thread",
      tone: m.medianFirstReplyMinutes != null && m.medianFirstReplyMinutes > 60 ? "warn" : undefined,
    },
    { label: "answered within 1h", value: pct(m.repliedWithinHour), hint: `Of ${m.ticketsOpened} tickets opened in the last ${m.windowDays} days` },
    {
      label: "answers / day",
      value: m.answersPerDay.toFixed(1),
      hint: `Checked community answers; ${pct(m.wrongAnswerShare)} graded wrong`,
      tone: m.wrongAnswerShare != null && m.wrongAnswerShare > 0.25 ? "warn" : undefined,
    },
    { label: "resolved / day", value: m.resolvedPerDay.toFixed(1), hint: "Tickets marked resolved" },
    {
      label: "tickets avoided",
      value: `~${m.ticketsAvoided}`,
      hint: `By ${m.fixes} recorded fix${m.fixes === 1 ? "" : "es"}: (rate before − rate since) × weeks since`,
      tone: m.ticketsAvoided > 0 ? "good" : undefined,
    },
  ];
  return (
    <section aria-label="Human contact" className="border-b border-ink-800/70 px-3 py-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Human contact · last {m.windowDays} days</h3>
      <div className="mt-2 grid grid-cols-3 gap-1.5 xl:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-md bg-ink-800/60 px-2 py-1.5" title={t.hint}>
            <div className={cx("text-sm font-semibold tabular-nums", t.tone === "good" ? "text-teal-300" : t.tone === "warn" ? "text-amber-300" : "text-ink-100")}>{t.value}</div>
            <div className="text-[10px] leading-tight text-ink-500">{t.label}</div>
          </div>
        ))}
      </div>
      <p className="mt-1.5 text-[10px] text-ink-500">More, faster human answers, and fewer tickets because the cause got fixed. Hover a number for how it&apos;s counted.</p>
    </section>
  );
}

function TrendCard({ t, isAdmin, onOpenTicket, onSaved, onError }: { t: TrendDTO; isAdmin: boolean; onOpenTicket: (id: number) => void; onSaved: () => void; onError: (m: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const name = t.category.replace("_", " ");
  const save = () =>
    api("/api/trends/fixes", { body: { category: t.category, note }, admin: true })
      .then(() => {
        setAdding(false);
        setNote("");
        onSaved();
      })
      .catch((e) => onError(e.message));

  const f = t.fix;
  const change = f && f.perWeekBefore > 0 ? Math.round(((f.perWeekAfter - f.perWeekBefore) / f.perWeekBefore) * 100) : null;
  return (
    <section data-category={t.category} className={cx("border-b border-ink-800/70 px-3 py-3", t.recurring && "bg-amber-500/5")}>
      <div className="flex items-baseline gap-2">
        <h3 className="text-sm font-semibold capitalize">{name}</h3>
        <span className={cx("text-xs tabular-nums", t.recurring ? "font-semibold text-amber-300" : "text-ink-500")}>
          {t.count} in {RECURRING_WINDOW_DAYS}d · threshold {t.threshold}
        </span>
      </div>
      {t.recurring && <p className="mt-1 text-xs font-semibold text-amber-300">🔁 Repeat issue: needs a permanent fix (docs, automation or product)</p>}
      <WeeklyBars weekly={t.weekly} category={name} />
      {t.terms.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px]">
          <span className="text-ink-500">Keeps coming up:</span>
          {t.terms.map((x) => (
            <span key={x.term} className="rounded bg-ink-800 px-1.5 py-0.5 text-ink-300">
              {x.term} <span className="text-ink-500">×{x.count}</span>
            </span>
          ))}
        </div>
      )}
      <ul className="mt-1.5 space-y-0.5">
        {t.examples.slice(0, 3).map((e) => (
          <li key={e.id}>
            <button className="max-w-full truncate text-left text-xs text-ink-300 hover:text-ink-100 hover:underline" onClick={() => onOpenTicket(e.id)}>
              #{e.id} {e.title} <span className="text-ink-500">· {timeAgo(e.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>
      {f && (
        <div className={cx("mt-2 rounded-md px-2.5 py-1.5 text-xs ring-1", f.perWeekAfter < f.perWeekBefore ? "bg-emerald-500/5 text-emerald-200 ring-emerald-500/30" : "bg-ink-850 text-ink-300 ring-ink-700")}>
          <div>
            🛠 Fix shipped {timeAgo(f.fixedAt)}: {f.note}
          </div>
          <div className="mt-0.5 tabular-nums">
            {f.perWeekBefore}/week before → {f.perWeekAfter}/week since
            {change != null && (change < 0 ? ` (${change}%, it's working)` : change > 0 ? ` (+${change}%, not working yet)` : " (no change yet)")}
          </div>
        </div>
      )}
      {adding ? (
        <div className="mt-2 flex gap-2">
          <input
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && note.trim().length >= 3 && save()}
            placeholder="What changed? e.g. rewrote the Postgres connection docs"
            className="min-w-0 flex-1 rounded-md bg-ink-850 px-2 py-1 text-xs ring-1 ring-ink-700 focus:outline-none focus:ring-brand/60"
          />
          <Button variant="primary" className="!py-1" disabled={note.trim().length < 3} onClick={save}>
            Save
          </Button>
          <Button variant="ghost" className="!py-1" onClick={() => setAdding(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        (t.recurring || f) && (
          <Button variant="ghost" className="mt-1.5 !px-0 !py-0.5" disabled={!isAdmin} title={isAdmin ? "Record a permanent fix, then watch whether tickets drop" : "Admin token required"} onClick={() => setAdding(true)}>
            + Record a fix
          </Button>
        )
      )}
    </section>
  );
}

/** Tickets per week, oldest left. One series: no legend; hover a bar for its count. */
function WeeklyBars({ weekly, category }: { weekly: number[]; category: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 240;
  const H = 36;
  const gap = 2;
  const bw = (W - gap * (weekly.length - 1)) / weekly.length;
  const max = Math.max(3, ...weekly);
  const label = (i: number) => (i === weekly.length - 1 ? "this week" : `${weekly.length - 1 - i}w ago`);
  return (
    <div className="relative mt-2 flex items-end gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-9 w-60 max-w-full" role="img" aria-label={`${category} tickets per week, last 8 weeks: ${weekly.join(", ")}`} onPointerLeave={() => setHover(null)}>
        <line x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} className="stroke-ink-700" strokeWidth={1} />
        {weekly.map((n, i) => {
          const h = n ? Math.max(3, (n / max) * (H - 2)) : 0;
          const x = i * (bw + gap);
          const r = Math.min(4, h, bw / 2); // rounded data end, square at the baseline
          return (
            <g key={i} onPointerEnter={() => setHover(i)}>
              <rect x={x} y={0} width={bw} height={H} fill="transparent" />
              {h > 0 && <path d={`M${x},${H} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z`} className={hover === i ? "fill-brand" : "fill-brand/60"} />}
            </g>
          );
        })}
      </svg>
      <span className="text-[10px] text-ink-500">{hover == null ? "8 weeks" : `${weekly[hover]} · ${label(hover)}`}</span>
    </div>
  );
}
