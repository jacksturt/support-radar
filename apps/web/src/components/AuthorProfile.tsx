// Any member's profile, opened from Bad actors, Helpers, a feed avatar or name, or
// a name in a ticket: who they are, their organisation, their risk over time (if
// any), their flagged messages first, then everything they've said.
import type { AuthorDTO, AuthorProfileDTO, ChannelDTO, MessageDTO, ModActionDTO, OrgDTO, RiskEventDTO } from "@radar/shared/dto";
import { BEHAVIOR_SIGNALS, FLAG_THRESHOLD, HELPER_THRESHOLD, HELPER_WINDOW_DAYS, RISK_HALF_LIFE_HOURS } from "@radar/shared/taxonomy";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { HistoryLink } from "./MessageHistory";
import { ModPanel } from "./ModPanel";
import type { AuthorActions } from "./Panels";
import { Avatar, cx, Empty, IntentTag, LabelChip, timeAgo, useTick } from "./ui";

export function AuthorProfile({
  authorId,
  live,
  channels,
  actions,
  isAdmin,
  act,
  onJump,
  onOpenHistory,
  onClose,
  covered = false,
}: {
  authorId: string;
  /**
   * The live author from the store, so risk and labels update while open. Only
   * people with some risk are in the store; for anyone else (a helper, say)
   * the profile's own copy is used.
   */
  live?: AuthorDTO;
  channels: ChannelDTO[];
  /** Live moderator actions from the store. */
  actions: ModActionDTO[];
  isAdmin: boolean;
  act: AuthorActions;
  onJump: (channelId: string) => void;
  onOpenHistory: (messageId: number) => void;
  onClose: () => void;
  /** A panel (message history) is open on top: Escape belongs to it. */
  covered?: boolean;
}) {
  useTick(30_000);
  const [profile, setProfile] = useState<AuthorProfileDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [highlight, setHighlight] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Refetch when the store says this author changed (new flag, new risk).
  const [orgSaved, setOrgSaved] = useState(0);
  const version = `${authorId}|${live?.risk}|${JSON.stringify(live?.labelCounts)}|${live?.org}|${orgSaved}`;
  useEffect(() => {
    let current = true;
    api<AuthorProfileDTO>(`/api/authors/${authorId}/profile`)
      .then((p) => current && (setProfile(p), setFailed(false)))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [version]);
  const author = live ?? profile?.author;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !covered && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [covered, onClose]);

  const channelName = (id: string) => channels.find((c) => c.id === id)?.name ?? "unknown";
  // A message can carry several risk events (its labels, then "edited after flag").
  const riskFor = useMemo(() => {
    const m = new Map<number, { delta: number; labels: string[] }>();
    for (const e of profile?.riskEvents ?? []) {
      if (e.messageId == null) continue;
      const r = m.get(e.messageId) ?? { delta: 0, labels: [] };
      m.set(e.messageId, { delta: r.delta + e.delta, labels: [...r.labels, ...e.labels] });
    }
    return m;
  }, [profile]);
  // Flagged now, or flagged once and then edited away: the risk ledger remembers.
  const flagged = (profile?.messages ?? []).filter((m) => m.analysis?.labels.length || riskFor.has(m.id));
  const help = profile?.helpfulness;

  const showMessage = (messageId: number | null) => {
    if (messageId == null) return;
    setHighlight(messageId);
    listRef.current?.querySelector(`[data-message-id="${messageId}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  if (!author)
    return (
      <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={onClose}>
        <aside aria-label="Profile" className="h-full w-full max-w-lg bg-ink-900 shadow-2xl ring-1 ring-ink-800" onClick={(e) => e.stopPropagation()}>
          <Empty>{failed ? "Couldn't load this profile." : "Loading…"}</Empty>
        </aside>
      </div>
    );

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={onClose}>
      <aside
        ref={listRef}
        aria-label={`Profile: ${author.displayName}`}
        className="h-full w-full max-w-lg overflow-y-auto bg-ink-900 shadow-2xl ring-1 ring-ink-800"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="sticky top-0 z-10 border-b border-ink-800 bg-ink-900/95 px-5 py-4 backdrop-blur">
          <div className="flex items-start gap-3">
            <Avatar author={author} size={44} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className={cx("truncate text-lg font-semibold", author.flagged && "text-rose-300")}>{author.displayName}</h2>
                {author.isBot && <span className="rounded bg-indigo-500/20 px-1 text-[10px] font-semibold text-indigo-200">BOT</span>}
                {author.flagged && <span className="text-[10px] font-semibold text-rose-400">FLAGGED</span>}
              </div>
              <div className="text-xs text-ink-500">
                @{author.username}
                {profile && <> · first seen {timeAgo(profile.firstSeen)} · last seen {timeAgo(profile.lastSeen)}</>}
              </div>
            </div>
            <button onClick={onClose} className="text-xl leading-none text-ink-500 hover:text-ink-100" aria-label="Close">
              ×
            </button>
          </div>
        </header>

        <div className="space-y-5 px-5 py-4">
          <div className={cx("grid gap-2 text-center", help?.answers.length ? "grid-cols-4" : "grid-cols-3")}>
            <Stat label="risk now" value={author.risk.toFixed(0)} tone={author.flagged ? "bad" : author.risk >= 1 ? "warn" : undefined} />
            <Stat label="flagged msgs" value={profile ? String(flagged.length) : "…"} tone={flagged.length ? "warn" : undefined} />
            <Stat label="messages" value={profile ? String(profile.messageCount) : "…"} />
            {help?.answers.length ? <Stat label="helpfulness" value={help.score.toFixed(1)} tone={help.score >= HELPER_THRESHOLD ? "good" : undefined} /> : null}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {Object.entries(author.labelCounts)
              .sort((x, y) => y[1] - x[1])
              .map(([l, n]) => (
                <LabelChip key={l} label={l} count={n} />
              ))}
          </div>

          {/* Live actions from the store, plus this member's older ones (a ban from last month isn't in the store). */}
          <OrgEditor key={author.org ?? ""} authorId={author.id} org={author.org} isAdmin={isAdmin} onSaved={() => setOrgSaved((n) => n + 1)} />

          <ModPanel author={author} actions={[...actions, ...(profile?.actions ?? []).filter((p) => !actions.some((a) => a.id === p.id))]} isAdmin={isAdmin} act={act} />

          <section>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">Risk over time</h3>
            {profile ? (
              profile.riskEvents.length ? (
                <RiskChart events={profile.riskEvents} onPick={showMessage} />
              ) : (
                <p className="text-sm text-ink-500">Nothing flagged, so no risk has been recorded.</p>
              )
            ) : (
              <div className="h-[150px] animate-pulse rounded bg-ink-800/50" />
            )}
            {(!profile || profile.riskEvents.length > 0) && (
              <p className="mt-1 text-[11px] text-ink-500">
                Each flagged message adds label weight × confidence; the score halves every {RISK_HALF_LIFE_HOURS}h. Flagged at {FLAG_THRESHOLD}. Click a dot to find its message.
              </p>
            )}
          </section>

          {failed && !profile && <Empty>Couldn't load this profile.</Empty>}

          {profile && (
            <>
              {/* Ordinary members have nothing flagged: skip the empty section (the stat above says 0). */}
              {flagged.length > 0 && (
                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">Flagged messages ({flagged.length})</h3>
                  <div className="space-y-2">
                    {flagged.map((m) => (
                      <MessageRow
                        key={m.id}
                        m={m}
                        channel={channelName(m.channelId)}
                        delta={riskFor.get(m.id)?.delta}
                        signals={riskFor.get(m.id)?.labels.filter((l) => l in BEHAVIOR_SIGNALS)}
                        highlight={highlight === m.id}
                        onJump={() => onJump(m.channelId)}
                        onOpenHistory={onOpenHistory}
                        detailed
                      />
                    ))}
                  </div>
                </section>
              )}

              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
                  All messages ({profile.messageCount}
                  {profile.messageCount > profile.messages.length ? `, latest ${profile.messages.length}` : ""})
                </h3>
                <div className="space-y-1.5">
                  {profile.messages.map((m) => (
                    <MessageRow key={m.id} m={m} channel={channelName(m.channelId)} highlight={false} onJump={() => onJump(m.channelId)} onOpenHistory={onOpenHistory} />
                  ))}
                </div>
              </section>

              {help && help.answers.length > 0 && (
                <section>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">Community answers checked</h3>
                  <p className="mb-2 text-xs text-ink-300">
                    ✅ {help.correct} correct · ◐ {help.partial} partly right · ⚠️ {help.incorrect} wrong
                    {help.unsure ? ` · ❔ ${help.unsure} unsure` : ""} in the last {HELPER_WINDOW_DAYS} days
                  </p>
                  <div className="space-y-1.5">
                    {help.answers.map((a) => (
                      <div key={a.message.id} className={cx("rounded-md bg-ink-800/30 px-3 py-2 text-sm", a.verdict === "incorrect" && "border-l-2 border-amber-500/60")}>
                        <div className="mb-0.5 flex items-center gap-2 text-[11px] text-ink-500">
                          <span className="truncate">on “{a.ticketTitle ?? `ticket #${a.ticketId}`}”</span>
                          <span className="shrink-0">· {timeAgo(a.message.createdAt)}</span>
                          <span className="ml-auto shrink-0 font-medium">{VERDICT_LABEL[a.verdict] ?? a.verdict}</span>
                        </div>
                        <div className="whitespace-pre-wrap break-words text-ink-100">{a.message.content}</div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {profile.actions.length > 0 && (
                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">Moderator actions</h3>
                  <ul className="space-y-1 text-xs text-ink-300">
                    {profile.actions.map((a) => (
                      <li key={a.id}>
                        {timeAgo(a.requestedAt)} · {ACTION_LABEL[a.type] ?? a.type} ·{" "}
                        <span className={a.status === "failed" ? "text-rose-300" : a.status === "done" ? "text-emerald-300" : "text-ink-500"}>
                          {a.status}
                          {a.result ? `: ${a.result}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

const VERDICT_LABEL: Record<string, string> = { correct: "✅ correct", partial: "◐ partly right", incorrect: "⚠️ wrong", unsure: "❔ unsure", failed: "check failed" };
const ACTION_LABEL: Record<string, string> = { timeout: "Timeout", ban: "Ban", unban: "Unbanned", rejoin: "Rejoined after a ban", open_thread: "Open thread", grant_role: "Helper role" };

function Stat({ label, value, tone }: { label: string; value: string; tone?: "bad" | "warn" | "good" }) {
  return (
    <div className="rounded-lg bg-ink-800/60 px-2 py-2">
      <div className={cx("text-lg font-semibold tabular-nums", tone === "bad" ? "text-rose-300" : tone === "warn" ? "text-amber-300" : tone === "good" ? "text-teal-300" : "text-ink-100")}>{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-ink-500">{label}</div>
    </div>
  );
}

function MessageRow({
  m,
  channel,
  delta,
  highlight,
  onJump,
  onOpenHistory,
  signals = [],
  detailed = false,
}: {
  m: MessageDTO;
  channel: string;
  delta?: number;
  /** Behavior signals recorded against this message, e.g. edited_after_flag. */
  signals?: string[];
  highlight: boolean;
  onJump: () => void;
  onOpenHistory: (id: number) => void;
  detailed?: boolean;
}) {
  const labels = m.analysis?.labels ?? [];
  return (
    <div
      data-message-id={detailed ? m.id : undefined}
      className={cx(
        "rounded-md px-3 py-2 text-sm",
        detailed ? "bg-rose-500/5 ring-1 ring-rose-500/25" : labels.length ? "border-l-2 border-rose-500/60 bg-ink-800/30" : "bg-ink-800/30",
        highlight && "ring-2 ring-amber-300",
      )}
    >
      <div className="mb-0.5 flex items-center gap-2 text-[11px] text-ink-500">
        <button className="hover:text-ink-100 hover:underline" onClick={onJump} title="Show this channel in the feed">
          #{channel}
        </button>
        <span>· {timeAgo(m.createdAt)}</span>
        {!m.deletedAt && <HistoryLink msg={m} onOpen={onOpenHistory} />}
        {m.analysis && <IntentTag intent={m.analysis.intent} />}
        {delta != null && <span className="ml-auto font-medium text-rose-300">+{delta.toFixed(1)} risk</span>}
      </div>
      {m.deletedAt ? <HistoryLink msg={m} onOpen={onOpenHistory} /> : <div className="whitespace-pre-wrap break-words text-ink-100">{m.content}</div>}
      {labels.length + signals.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {labels.map((l) => (
            <LabelChip key={l} label={l} confidence={m.analysis?.labelConfidence[l]} />
          ))}
          {signals.map((l) => (
            <LabelChip key={l} label={l} />
          ))}
        </div>
      )}
      {detailed && m.analysis?.rationale && <p className="mt-1 text-xs italic text-ink-500">{m.analysis.rationale}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Risk chart: one series, so no legend. The score jumps at each flagged
// message and decays exponentially between them, exactly as the analyzer
// computes it, so the curve is drawn by sampling the decay between steps.

const W = 480;
const H = 150;
const PAD = { l: 28, r: 10, t: 10, b: 20 };
const decay = (v: number, ms: number) => v * Math.pow(0.5, ms / 3_600_000 / RISK_HALF_LIFE_HOURS);

function RiskChart({ events, onPick }: { events: RiskEventDTO[]; onPick: (messageId: number | null) => void }) {
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const now = Date.now();
  const steps = events.map((e) => ({ ...e, t: new Date(e.at).getTime() }));
  const first = steps[0]!.t;
  const t0 = first - Math.max(10 * 60_000, (now - first) * 0.05);
  const t1 = now;

  // Value just after each step, carrying the decayed previous value forward.
  const after: number[] = [];
  steps.forEach((s, i) => after.push((i ? decay(after[i - 1]!, s.t - steps[i - 1]!.t) : 0) + s.delta));
  const valueAt = (t: number) => {
    let i = -1;
    while (i + 1 < steps.length && steps[i + 1]!.t <= t) i++;
    return i < 0 ? 0 : decay(after[i]!, t - steps[i]!.t);
  };

  // Sample: flat zero before the first step, a vertical jump at each step,
  // decay curves between steps and up to now.
  const pts: [number, number][] = [[t0, 0]];
  steps.forEach((s, i) => {
    pts.push([s.t, i ? decay(after[i - 1]!, s.t - steps[i - 1]!.t) : 0], [s.t, after[i]!]);
    const end = steps[i + 1]?.t ?? t1;
    const n = 24;
    for (let k = 1; k <= n; k++) {
      const t = s.t + ((end - s.t) * k) / n;
      if (t < end || i === steps.length - 1) pts.push([t, decay(after[i]!, t - s.t)]);
    }
  });

  const yMax = Math.max(FLAG_THRESHOLD * 1.3, ...after) * 1.1;
  const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - (v / yMax) * (H - PAD.t - PAD.b);
  const line = pts.map(([t, v], i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const area = `${line}L${x(t1).toFixed(1)},${y(0)}L${x(t0).toFixed(1)},${y(0)}Z`;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    if (px < PAD.l || px > W - PAD.r) return setHover(null);
    setHover({ x: px, t: t0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (t1 - t0) });
  };
  const hv = hover ? valueAt(hover.t) : 0;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none select-none"
        role="img"
        aria-label={`Risk over time, now ${valueAt(now).toFixed(0)}, flag threshold ${FLAG_THRESHOLD}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {/* recessive axes */}
        <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} className="stroke-ink-700" strokeWidth={1} />
        <text x={PAD.l - 4} y={y(0)} dy="0.32em" textAnchor="end" className="fill-ink-500 text-[10px]">0</text>
        <text x={PAD.l - 4} y={y(yMax)} dy="0.7em" textAnchor="end" className="fill-ink-500 text-[10px]">{Math.round(yMax)}</text>
        <text x={PAD.l} y={H - 4} className="fill-ink-500 text-[10px]">{timeAgo(new Date(t0).toISOString(), now)}</text>
        <text x={W - PAD.r} y={H - 4} textAnchor="end" className="fill-ink-500 text-[10px]">now</text>

        {/* flag threshold */}
        <line x1={PAD.l} x2={W - PAD.r} y1={y(FLAG_THRESHOLD)} y2={y(FLAG_THRESHOLD)} className="stroke-rose-400/60" strokeDasharray="4 4" strokeWidth={1} />
        <text x={W - PAD.r} y={y(FLAG_THRESHOLD) - 4} textAnchor="end" className="fill-ink-300 text-[10px]">flagged at {FLAG_THRESHOLD}</text>

        <path d={area} className="fill-rose-400/10" />
        <path d={line} fill="none" className="stroke-rose-400" strokeWidth={2} strokeLinejoin="round" />

        {/* one dot per flagged message; bigger invisible hit target */}
        {steps.map((s, i) => (
          <g key={i} className="cursor-pointer" onClick={() => onPick(s.messageId)}>
            <circle cx={x(s.t)} cy={y(after[i]!)} r={10} fill="transparent" />
            <circle cx={x(s.t)} cy={y(after[i]!)} r={4} className="fill-rose-400 stroke-ink-900" strokeWidth={2}>
              <title>{`+${s.delta.toFixed(1)} · ${s.labels.join(", ")} · ${timeAgo(s.at, now)}`}</title>
            </circle>
          </g>
        ))}

        {hover && (
          <g pointerEvents="none">
            <line x1={hover.x} x2={hover.x} y1={PAD.t} y2={y(0)} className="stroke-ink-500" strokeWidth={1} />
            <circle cx={hover.x} cy={y(hv)} r={4} className="fill-ink-100 stroke-ink-900" strokeWidth={2} />
          </g>
        )}
      </svg>
      {hover && (
        <div
          className="pointer-events-none absolute top-0 rounded bg-ink-800 px-2 py-1 text-[11px] text-ink-100 shadow ring-1 ring-ink-700"
          style={{ left: `${(hover.x / W) * 100}%`, transform: hover.x > W / 2 ? "translateX(calc(-100% - 8px))" : "translateX(8px)" }}
        >
          Risk {hv.toFixed(1)} · {timeAgo(new Date(hover.t).toISOString(), now)}
        </div>
      )}
    </div>
  );
}

/** Tag a member with their customer organisation (a stand-in for Railway teams). */
function OrgEditor({ authorId, org, isAdmin, onSaved }: { authorId: string; org: string | null; isAdmin: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(org ?? "");
  const [saving, setSaving] = useState(false);
  const [orgs, setOrgs] = useState<OrgDTO[]>([]);
  const input = useRef<HTMLInputElement>(null);
  // Existing orgs come from the API, not the store, which only holds some members.
  useEffect(() => {
    if (!editing) return;
    let live = true;
    api<OrgDTO[]>("/api/orgs")
      .then((list) => live && setOrgs(list))
      .catch(() => {});
    return () => {
      live = false;
      setOrgs([]);
    };
  }, [editing]);
  // Case-insensitive, so "acme" offers "Acme Rockets" in its existing spelling.
  const typed = value.trim().toLowerCase();
  const matches = orgs.filter((o) => o.name !== value.trim() && o.name.toLowerCase().includes(typed)).slice(0, 8);
  const save = () => {
    setSaving(true);
    api(`/api/authors/${authorId}/org`, { body: { org: value.trim() || null }, admin: true })
      .then(() => {
        setEditing(false);
        onSaved();
      })
      .catch(() => {})
      .finally(() => setSaving(false));
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Organisation">
      <span className="text-ink-500">🏢 Organisation</span>
      {editing ? (
        <>
          <input
            ref={input}
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            maxLength={80}
            placeholder="e.g. Acme Rockets"
            className="min-w-0 flex-1 rounded-md bg-ink-850 px-2 py-1 ring-1 ring-ink-700 focus:outline-none focus:ring-brand/60"
          />
          {/* Right after the input for tab order; order-last puts it on its own line below. */}
          {matches.length > 0 && (
            <div className="order-last flex w-full flex-wrap items-center gap-1.5" role="group" aria-label="Existing organisations">
              <span className="text-ink-500">Existing:</span>
              {matches.map((o) => (
                <button
                  key={o.name}
                  className="rounded bg-violet-500/10 px-1.5 py-0.5 text-violet-200 ring-1 ring-violet-400/30 hover:bg-violet-500/20"
                  title={`${o.members} member${o.members === 1 ? "" : "s"}`}
                  onClick={() => {
                    setValue(o.name);
                    input.current?.focus();
                  }}
                >
                  {o.name}
                </button>
              ))}
            </div>
          )}
          <button className="rounded-md bg-brand px-2 py-1 font-medium text-ink-950 disabled:opacity-40" disabled={saving} onClick={save}>
            Save
          </button>
          <button className="text-ink-400 hover:text-ink-100" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </>
      ) : (
        <>
          <span className={org ? "font-medium text-violet-200" : "text-ink-500"}>{org ?? "none"}</span>
          <button className="text-ink-400 hover:text-ink-100 disabled:opacity-40" disabled={!isAdmin} title={isAdmin ? "Set which customer organisation they're from" : "Admin token required"} onClick={() => setEditing(true)}>
            {org ? "Change" : "Set"}
          </button>
        </>
      )}
    </div>
  );
}
