import type { AuthorDTO, MessageDTO, ModActionDTO, TicketDTO, TicketReplyDTO } from "@radar/shared/dto";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { Avatar, Button, cx, Empty, LabelChip, PriorityBadge, ProfileName, timeAgo, useTick } from "./ui";
import { ReplyAssist } from "./ReplyAssist";
import { HistoryLink } from "./MessageHistory";
import { ModPanel } from "./ModPanel";
import { AppLink, openInApp } from "./AppLinks";
import { applyTicketSort, TICKET_SORTS, useTicketSort, type TicketSort } from "./ticketSort";

/** After "Open ticket thread in Discord", how long the drawer will still open the new thread in the app by itself. */
const OPEN_IN_APP_WITHIN_MS = 15_000;

const PRIORITY_ORDER: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
/** Sort rank: the ticket's priority, raised to at least high when a scam is aimed at the asker. */
const rank = (t: TicketDTO) => Math.min(PRIORITY_ORDER[t.priority] ?? 9, t.scamTargeted ? PRIORITY_ORDER.high! : 9);

/** How the community has responded to a ticket. A wrong answer is worse than none. */
const ANSWER_STATE: Record<string, { label: string; className: string; title: string }> = {
  unanswered: { label: "no reply", className: "text-ink-500", title: "Nobody has answered yet" },
  answered: { label: "✅ answered", className: "text-emerald-400", title: "A community answer was checked and looks correct" },
  replied: { label: "💬 replied", className: "text-emerald-300", title: "Someone other than the asker replied on Discord: a reply to their message, or in the ticket's thread (not checked)" },
  unverified: { label: "❔ answered, unverified", className: "text-sky-300", title: "Answered, but the answer is incomplete or couldn't be verified" },
  wrong_answer: { label: "⚠️ possibly wrong answer", className: "text-amber-300 font-semibold", title: "A community answer looks incorrect; support should step in" },
};

/** The tag a ticket's answer state shows as. Anything unrecognised shows as "no reply". */
const answerTag = (state: string) => (Object.hasOwn(ANSWER_STATE, state) ? state : "unanswered");

/**
 * Whether a ticket shows the "no reply" tag. The tag (AnswerState) and the
 * Unanswered filter both decide through this, so they can't drift apart.
 */
export const showsNoReply = (t: Pick<TicketDTO, "answerState">) => answerTag(t.answerState) === "unanswered";

export function AnswerState({ state }: { state: string }) {
  const s = ANSWER_STATE[answerTag(state)]!;
  return (
    <span className={s.className} title={s.title}>
      {s.label}
    </span>
  );
}

const VERDICT: Record<string, { label: string; className: string }> = {
  pending: { label: "checking…", className: "bg-ink-700 text-ink-300 animate-pulse" },
  correct: { label: "✅ looks correct", className: "bg-emerald-500/15 text-emerald-300" },
  partial: { label: "◐ partly right", className: "bg-sky-500/15 text-sky-300" },
  incorrect: { label: "⚠️ looks wrong", className: "bg-amber-500/20 text-amber-200" },
  unsure: { label: "❔ can't verify", className: "bg-ink-700 text-ink-300" },
  failed: { label: "check failed", className: "bg-ink-700 text-ink-500" },
};

const isActive = (t: TicketDTO) => t.status === "suggested" || t.status === "open";

/**
 * The Tickets tab's filters. "Unanswered" is every Active ticket whose card
 * shows "no reply" (showsNoReply), whatever its priority, kind or whether a
 * thread is open: what a card says and what the filter lists must agree.
 */
type TicketFilter = "active" | "unanswered" | "closed";
const TICKET_FILTERS: Record<TicketFilter, { label: string; title?: string; empty: string; match: (t: TicketDTO) => boolean }> = {
  active: { label: "Active", empty: "No tickets yet. They appear when someone asks for help.", match: isActive },
  unanswered: {
    label: "Unanswered",
    title: "Active tickets tagged \"no reply\": nobody's answer has been linked to them yet",
    empty: "Every active ticket has a reply.",
    match: (t) => isActive(t) && showsNoReply(t),
  },
  closed: { label: "Closed", empty: "No closed tickets.", match: (t) => t.status === "resolved" || t.status === "dismissed" },
};

export function TicketList({ tickets, onOpen, onOpenAuthor }: { tickets: TicketDTO[]; onOpen: (id: number) => void; onOpenAuthor?: (authorId: string) => void }) {
  useTick();
  const [filter, setFilter] = useState<TicketFilter>("active");
  const [sort, setSort] = useTicketSort();
  const sorted = tickets
    .filter((t) => TICKET_FILTERS[filter].match(t))
    // 1. Priority first, so an urgent outage (P0) is never buried. A ticket
    //    where a scammer is working the asker counts as at least high (P1):
    //    harm in progress, but not above a production outage.
    // 2. Within a priority: scam, then asked for an engineer, then said the
    //    bot's docs didn't help ("needs a human"), then a wrong
    //    community answer (that person has probably stopped waiting for
    //    help), then most recently updated.
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        Number(b.scamTargeted) - Number(a.scamTargeted) ||
        Number(!!b.engineer) - Number(!!a.engineer) ||
        Number(b.selfServe?.state === "escalated") - Number(a.selfServe?.state === "escalated") ||
        Number(b.answerState === "wrong_answer") - Number(a.answerState === "wrong_answer") ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  const visible = applyTicketSort(sorted, sort);
  return (
    <div>
      <div className="flex flex-wrap gap-1 px-3 py-2 text-xs">
        {(Object.keys(TICKET_FILTERS) as TicketFilter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            title={TICKET_FILTERS[f].title}
            className={cx("rounded px-2 py-1", filter === f ? "bg-ink-800 text-ink-100" : "text-ink-500 hover:text-ink-300")}
          >
            {TICKET_FILTERS[f].label}
          </button>
        ))}
        <select
          aria-label="Sort tickets"
          value={sort}
          onChange={(e) => setSort(e.target.value as TicketSort)}
          className="ml-auto rounded bg-ink-850 px-1 py-1 text-ink-300 ring-1 ring-ink-700 focus:outline-none"
        >
          {(Object.keys(TICKET_SORTS) as TicketSort[]).map((s) => (
            <option key={s} value={s}>
              {TICKET_SORTS[s]}
            </option>
          ))}
        </select>
      </div>
      {visible.length === 0 && <Empty>{TICKET_FILTERS[filter].empty}</Empty>}
      <ul>
      {visible.map((t) => (
        <li key={t.id} className={cx("flex items-start border-b border-ink-800/70 hover:bg-ink-850", t.answerState === "wrong_answer" && "bg-amber-500/5")}>
        <button onClick={() => onOpen(t.id)} className="min-w-0 flex-1 px-3 py-2.5 text-left">
          <div className="flex items-center gap-2">
            {t.scamTargeted && (
              <span className="shrink-0 rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-red-200" title="A scam-labeled message replied to or mentioned this person">
                🚨 SCAM
              </span>
            )}
            {t.engineer && (
              <span className="shrink-0 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200" title="Asked for a human with /engineer">
                🛠 ENGINEER
              </span>
            )}
            <PriorityBadge priority={t.priority} />
            <span className="truncate text-sm font-medium">{t.title}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 whitespace-nowrap text-[11px] text-ink-500">
            <span>#{t.id}</span>
            <span>{t.category.replace("_", " ")}</span>
            {t.author.org && <OrgTag org={t.author.org} />}
            <span>·</span>
            {sort === "newest" ? <span title="When the ticket was opened">opened {timeAgo(t.createdAt)}</span> : <span>{timeAgo(t.updatedAt)}</span>}
            {t.selfServe && <SelfServeTag state={t.selfServe.state} />}
            {t.messageIds.length > 1 && <span>· {t.messageIds.length} msgs</span>}
            {t.status === "open" && <span className="text-emerald-400">● thread open</span>}
            {t.linear && <span className="text-indigo-300">◆ {t.linear.identifier}</span>}
            <span className="ml-auto">
              <AnswerState state={t.answerState} />
            </span>
          </div>
        </button>
        {/* The asker, top right: a sibling of the open-ticket button, never inside it. */}
        <ProfileName author={t.author} onOpen={onOpenAuthor} className="mr-3 mt-3 max-w-[6rem] shrink-0 truncate text-[11px] text-ink-300 md:max-w-[9rem]" />
        </li>
      ))}
      </ul>
    </div>
  );
}

/** The member actions a moderator can send, by mod_actions type, and the API route for each. */
export type AuthorActionKind = "timeout" | "ban" | "grant_role";
const ACTION_ROUTE: Record<AuthorActionKind, string> = { timeout: "timeout", ban: "ban", grant_role: "helper-role" };

/** Member actions: which have a POST in flight (before the action row streams back), and how to send one. */
export function useAuthorActions(onError: (m: string) => void) {
  const [sending, setSending] = useState<Set<string>>(new Set());
  const request = (kind: AuthorActionKind, id: string, body: { minutes?: number; message?: string } = {}) => {
    const key = `${kind}:${id}`;
    setSending((s) => new Set(s).add(key));
    const done = () =>
      setSending((s) => {
        const n = new Set(s);
        n.delete(key);
        return n;
      });
    api(`/api/authors/${id}/${ACTION_ROUTE[kind]}`, { body, admin: true })
      .then(done)
      .catch((e) => {
        done();
        onError(e.message);
      });
  };
  return { isSending: (kind: AuthorActionKind, id: string) => sending.has(`${kind}:${id}`), request };
}
export type AuthorActions = ReturnType<typeof useAuthorActions>;

/** The latest action of a kind against a member, as it streams back. */
/**
 * The member's newest action of this kind. For bans, a later `unban` or
 * `rejoin` (recorded by the bot when Discord lifts the ban or they come back)
 * means there's no ban in force, so none is returned.
 */
export function latestAction(actions: ModActionDTO[], kind: AuthorActionKind, authorId: string): ModActionDTO | undefined {
  const types: readonly string[] = kind === "ban" ? ["ban", "unban", "rejoin"] : [kind];
  const newest = actions.filter((a) => types.includes(a.type) && a.targetAuthorId === authorId).sort((a, b) => b.id - a.id)[0];
  return newest?.type === kind ? newest : undefined;
}

export function BadActors({
  authors,
  actions,
  isAdmin,
  act,
  onOpen,
}: {
  authors: AuthorDTO[];
  actions: ModActionDTO[];
  isAdmin: boolean;
  act: AuthorActions;
  onOpen: (authorId: string) => void;
}) {
  useTick(15_000); // the "m left" countdown
  const ranked = authors.filter((a) => a.risk >= 1).sort((a, b) => b.risk - a.risk);
  const max = Math.max(50, ...ranked.map((a) => a.risk));
  if (!ranked.length) return <Empty>No one has been flagged. 🎉</Empty>;
  return (
    <div>
      {ranked.map((a) => (
        <div key={a.id} className="border-b border-ink-800/70 px-3 py-3">
          <button
            className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-ink-800/60"
            onClick={() => onOpen(a.id)}
            title="Open profile: risk over time and message history"
          >
            <Avatar author={a} size={28} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className={cx("truncate text-sm font-medium", a.flagged && "text-rose-300")}>{a.displayName}</span>
                {a.flagged && <span className="text-[10px] font-semibold text-rose-400">FLAGGED</span>}
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded bg-ink-800" title={`Risk ${a.risk} (decays by half every 24h)`}>
                <div className={cx("h-full rounded", a.flagged ? "bg-rose-500" : "bg-amber-400/70")} style={{ width: `${Math.min(100, (a.risk / max) * 100)}%` }} />
              </div>
            </div>
            <span className="w-10 text-right text-xs tabular-nums text-ink-300">{a.risk.toFixed(0)}</span>
            <span className="text-ink-500" aria-hidden>›</span>
          </button>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {Object.entries(a.labelCounts)
              .sort((x, y) => y[1] - x[1])
              .map(([l, n]) => (
                <LabelChip key={l} label={l} count={n} />
              ))}
            <QuickModControls authorId={a.id} actions={actions} isAdmin={isAdmin} act={act} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Bad actors rows: a quick 10-minute timeout and a ban (which asks to confirm).
 * Other durations, a message to the member, and the Helper role are on the profile.
 */
function QuickModControls({ authorId, actions, isAdmin, act }: { authorId: string; actions: ModActionDTO[]; isAdmin: boolean; act: AuthorActions }) {
  const ban = latestAction(actions, "ban", authorId);
  return (
    <span className="ml-auto flex items-center gap-2">
      {ban?.status !== "done" && (
        <TimeoutControl
          action={latestAction(actions, "timeout", authorId)}
          sending={act.isSending("timeout", authorId)}
          isAdmin={isAdmin}
          onTimeout={() => act.request("timeout", authorId, { minutes: 10 })}
        />
      )}
      <BanControl action={ban} sending={act.isSending("ban", authorId)} isAdmin={isAdmin} onBan={() => act.request("ban", authorId)} />
    </span>
  );
}

/**
 * The timeout button reflects the member's latest timeout action as it streams
 * back from the bot: sending → waiting for the bot → timed out (with time left)
 * or failed (with Discord's reason, and a retry).
 */
/** "9m left", "5h left", "6d left". */
export function timeLeft(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return m < 120 ? `${m}m left` : m < 48 * 60 ? `${Math.ceil(m / 60)}h left` : `${Math.ceil(m / 1440)}d left`;
}

/** The "timed out" chip, or nothing when no timeout is running. */
export function TimedOutChip({ action }: { action?: ModActionDTO }) {
  const until = action?.until ? Date.parse(action.until) : 0;
  // `until` is server time; if this browser's clock runs a few seconds slow, a 60m timeout
  // would show "61m left". Never show more than the timeout's own length (both server times).
  const length = action?.completedAt ? until - Date.parse(action.completedAt) : Infinity;
  const msLeft = Math.min(until - Date.now(), length);
  if (!until || msLeft <= 0) return null;
  return (
    <span className="rounded-md bg-rose-500/10 px-2 py-1 text-xs font-medium text-rose-200 ring-1 ring-rose-500/30" title={action?.result ?? undefined}>
      ⏱ Timed out · {timeLeft(msLeft)}
    </span>
  );
}

export function TimeoutControl({ action, sending, isAdmin, onTimeout }: { action?: ModActionDTO; sending: boolean; isAdmin: boolean; onTimeout: () => void }) {
  if (action?.until && new Date(action.until).getTime() > Date.now()) return <TimedOutChip action={action} />;
  const pending = sending || action?.status === "pending";
  const failed = !pending && action?.status === "failed";
  return (
    <span className="flex items-center gap-2">
      {failed && (
        <span className="max-w-[14rem] truncate text-[11px] text-rose-300" title={action?.result ?? undefined}>
          Failed: {action?.result}
        </span>
      )}
      <Button
        variant="danger"
        className="!py-1"
        disabled={!isAdmin || pending}
        title={isAdmin ? "Time this member out in Discord for 10 minutes" : "Admin token required"}
        onClick={onTimeout}
      >
        {pending ? "Timing out…" : failed ? "Retry timeout" : "Timeout 10m"}
      </Button>
    </span>
  );
}

/**
 * Ban asks twice: the first click arms it ("Confirm ban?") for a few seconds,
 * the second sends it. Unlike a timeout it doesn't wear off, so one stray click
 * shouldn't be enough. Then: Banning… → ⛔ Banned, or Discord's error and a retry.
 */
export function BanControl({ action, sending, isAdmin, onBan }: { action?: ModActionDTO; sending: boolean; isAdmin: boolean; onBan: () => void }) {
  const [armed, setArmed] = useArmed();
  if (action?.status === "done") return <BannedChip action={action} />;
  const pending = sending || action?.status === "pending" || action?.status === "running";
  const failed = !pending && action?.status === "failed";
  return (
    <span className="flex items-center gap-2">
      {failed && (
        <span className="max-w-[14rem] truncate text-[11px] text-rose-300" title={action?.result ?? undefined}>
          Ban failed: {action?.result}
        </span>
      )}
      <Button
        variant="danger"
        className={cx("!py-1", armed && "!bg-rose-600 !text-white")}
        disabled={!isAdmin || pending}
        title={isAdmin ? "Ban this member from the Discord server. Asks you to confirm." : "Admin token required"}
        onClick={() => {
          if (!armed) return setArmed(true);
          setArmed(false);
          onBan();
        }}
      >
        {pending ? "Banning…" : armed ? "Confirm ban?" : failed ? "Retry ban" : "Ban"}
      </Button>
    </span>
  );
}

export function BannedChip({ action }: { action: ModActionDTO }) {
  return (
    <span className="rounded-md bg-rose-500/15 px-2 py-1 text-xs font-medium text-rose-200 ring-1 ring-rose-500/40" title={action.result ?? undefined}>
      ⛔ Banned
    </span>
  );
}

/** A two-step confirm: armed for 4 seconds after the first click, then it disarms itself. */
export function useArmed() {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return [armed, setArmed] as const;
}

function SelfServeSection({ selfServe }: { selfServe: NonNullable<TicketDTO["selfServe"]> }) {
  const help = selfServe.help!;
  const s = SELF_SERVE[selfServe.state];
  return (
    <section aria-label="Self-serve help" className="space-y-1.5 rounded-lg bg-violet-500/5 p-3 ring-1 ring-violet-500/25">
      <div className="flex items-center gap-2 text-xs">
        <span className="font-semibold text-violet-200">📚 The bot offered</span>
        <span className={cx("ml-auto", s.className)}>{s.label}</span>
      </div>
      <ul className="space-y-0.5 text-xs">
        {help.docs.map((d) => (
          <li key={d.url}>
            <a href={d.url} target="_blank" rel="noreferrer" className="text-ink-200 hover:underline">
              📘 {d.title} ↗
            </a>
          </li>
        ))}
        {help.answers.map((a) => (
          <li key={a.ticketId} className="flex flex-wrap items-baseline gap-x-2">
            <AppLink url={a.url} className="text-ink-200 hover:underline">
              💬 Answered before (#{a.ticketId}): {a.title} ↗
            </AppLink>
          </li>
        ))}
      </ul>
      {help.messageUrl && (
        <div className="flex items-baseline gap-2 text-[11px]">
          <AppLink url={help.messageUrl} className="text-violet-300 hover:underline">
            See the bot&apos;s reply in Discord ↗
          </AppLink>
        </div>
      )}
    </section>
  );
}

/** Other active tickets from the same organisation: one problem often involves several people from one team. */
function SameOrg({ ticket, tickets, onOpenTicket }: { ticket: TicketDTO; tickets: TicketDTO[]; onOpenTicket?: (id: number) => void }) {
  const org = ticket.author.org!;
  const same = tickets.filter((t) => t.id !== ticket.id && t.author.org === org && (t.status === "suggested" || t.status === "open"));
  return (
    <section aria-label="Same organisation" className="space-y-1.5 rounded-lg bg-ink-850 p-3 ring-1 ring-ink-800">
      <div className="text-xs font-semibold text-violet-200">🏢 {org}</div>
      {same.length ? (
        <ul className="space-y-0.5">
          {same.map((t) => (
            <li key={t.id}>
              <button className="max-w-full truncate text-left text-xs text-ink-300 hover:text-ink-100 hover:underline" onClick={() => onOpenTicket?.(t.id)}>
                #{t.id} {t.title} <span className="text-ink-500">· {t.author.displayName} · {t.priority}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-ink-500">No other open tickets from {org}.</p>
      )}
    </section>
  );
}

const AUDIT_VERB: Record<string, string> = { timeout: "Timeout", ban: "Ban", unban: "Unbanned:", rejoin: "Rejoined after a ban:", grant_role: "Helper role for" };

export function AuditLog({ actions, authors, onOpenAuthor }: { actions: ModActionDTO[]; authors: Record<string, AuthorDTO>; onOpenAuthor?: (authorId: string) => void }) {
  useTick();
  if (!actions.length) return <Empty>No moderator actions yet.</Empty>;
  return (
    <div>
      {[...actions]
        .sort((a, b) => b.id - a.id)
        .map((a) => (
          <div key={a.id} className="border-b border-ink-800/70 px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className={cx("font-semibold", a.status === "done" ? "text-emerald-400" : a.status === "failed" ? "text-red-400" : "text-amber-300")}>{a.status}</span>
              <span className="text-ink-100">
                {a.type === "open_thread" ? (
                  `Open thread for ticket #${a.ticketId}`
                ) : a.type === "join_thread" ? (
                  `Join thread for ticket #${a.ticketId}`
                ) : !a.targetAuthorId ? (
                  (AUDIT_VERB[a.type] ?? a.type)
                ) : (
                  <>
                    {AUDIT_VERB[a.type] ?? a.type}{" "}
                    {/* The member acted on (the moderator below is not linked: moderators aren't necessarily members). */}
                    <ProfileName author={{ id: a.targetAuthorId, displayName: authors[a.targetAuthorId]?.displayName ?? "unknown member" }} onOpen={onOpenAuthor} />
                  </>
                )}
              </span>
              <span className="ml-auto text-ink-500">{timeAgo(a.requestedAt)}</span>
            </div>
            {a.requestedBy && <div className="mt-0.5 text-ink-400">by {a.requestedBy}</div>}
            {a.result && <div className="mt-0.5 text-ink-500">{a.result}</div>}
          </div>
        ))}
    </div>
  );
}

/** 🏢 Acme Rockets: which customer organisation a member is from. */
export function OrgTag({ org }: { org: string }) {
  return (
    <span className="max-w-[9rem] truncate rounded bg-violet-500/10 px-1.5 text-violet-200 ring-1 ring-violet-400/30" title={`Organisation: ${org}`}>
      🏢 {org}
    </span>
  );
}

const SELF_SERVE = {
  offered: { label: "📚 docs sent", title: "The bot replied with matching docs and earlier answers; waiting for the asker", className: "text-violet-300" },
  solved: { label: "✅ self-served", title: "The asker said the docs or an earlier answer solved it", className: "text-emerald-300" },
  escalated: { label: "🙋 needs a human", title: "The asker said the docs didn't help: priority went up a level", className: "font-semibold text-amber-300" },
} as const;

function SelfServeTag({ state }: { state: keyof typeof SELF_SERVE }) {
  const s = SELF_SERVE[state];
  return (
    <span className={s.className} title={s.title}>
      {s.label}
    </span>
  );
}

export function TicketDrawer({
  ticket,
  tickets = [],
  isAdmin,
  onClose,
  onError,
  onOpenAuthor,
  onOpenHistory,
  onOpenTicket,
  covered = false,
  linear = null,
  actions = [],
  act,
  thread = null,
}: {
  ticket: TicketDTO;
  /** The ticket's Discord thread section (TicketThread), when it has a thread. */
  thread?: ReactNode;
  /** Every ticket in the store, for "also from this organisation". */
  tickets?: TicketDTO[];
  isAdmin: boolean;
  /** Linear is connected here: offer "Create Linear issue". assignee = the signed-in moderator's linked Linear name, if any. */
  linear?: { assignee: string | null } | null;
  onClose: () => void;
  onError: (m: string) => void;
  onOpenTicket?: (id: number) => void;
  /** Open someone's profile: the asker, a community answerer, or a scam poster. It stacks over this drawer. */
  onOpenAuthor?: (authorId: string) => void;
  /** A profile or history panel is open on top: Escape closes that, not this drawer. */
  covered?: boolean;
  onOpenHistory: (messageId: number) => void;
  /** Live moderator actions from the store, so the scam alert's Moderate box shows a ban or timeout already in place. */
  actions?: ModActionDTO[];
  /** Queues a timeout or ban against a scam's poster (the same hook as the profile's Moderate box). */
  act?: AuthorActions;
}) {
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [replies, setReplies] = useState<TicketReplyDTO[]>([]);
  const [scams, setScams] = useState<MessageDTO[]>([]);
  const [requested, setRequested] = useState(false);
  const [creatingIssue, setCreatingIssue] = useState(false);
  useEffect(() => {
    api<{ messages: MessageDTO[]; replies: TicketReplyDTO[]; scams?: MessageDTO[] }>(`/api/tickets/${ticket.id}`)
      .then((r) => {
        setMessages(r.messages);
        setReplies(r.replies);
        setScams(r.scams ?? []);
      })
      .catch(() => {});
    // updatedAt changes whenever a reply is linked or checked
  }, [ticket.id, ticket.messageIds.length, ticket.updatedAt, ticket.scamTargeted]);

  useEffect(() => {
    // Escape in a text box (e.g. the scam alert's message to the member) keeps the drawer and the half-typed text.
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !covered && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [covered, onClose]);

  const setStatus = (status: string) => api(`/api/tickets/${ticket.id}/status`, { body: { status }, admin: true }).catch((e) => onError(e.message));
  // The API only queues the request: the bot makes the thread (and adds this moderator)
  // afterwards. When ticket.changed brings the thread's link back, open it in the Discord app,
  // for the ticket that was clicked and only while the click is recent (the badge covers the rest).
  // The drawer isn't remounted when another ticket opens in it, so a switch forgets the request.
  const openWhenReady = useRef<{ ticketId: number; at: number } | null>(null);
  useEffect(() => {
    openWhenReady.current = null;
    setRequested(false);
  }, [ticket.id]);
  useEffect(() => {
    const want = openWhenReady.current;
    if (want?.ticketId === ticket.id && ticket.threadUrl) {
      openWhenReady.current = null;
      if (Date.now() - want.at < OPEN_IN_APP_WITHIN_MS) openInApp(ticket.threadUrl);
    }
  }, [ticket.id, ticket.threadUrl]);
  // A click on an existing thread's link also asks the bot to add this moderator (it does nothing
  // if they're in it already). In the background: the link opens straight away.
  const joinThread = () => {
    if (isAdmin) api(`/api/tickets/${ticket.id}/open-thread`, { method: "POST", admin: true }).catch(() => {});
  };
  const openThread = () => {
    openWhenReady.current = { ticketId: ticket.id, at: Date.now() };
    setRequested(true);
    api(`/api/tickets/${ticket.id}/open-thread`, { method: "POST", admin: true }).catch((e) => {
      openWhenReady.current = null;
      setRequested(false);
      onError(e.message);
    });
  };

  // The issue link appears when ticket.changed arrives with it.
  const createIssue = () => {
    setCreatingIssue(true);
    api(`/api/tickets/${ticket.id}/linear`, { method: "POST", admin: true })
      .catch((e) => onError(e.message))
      .finally(() => setCreatingIssue(false));
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={onClose}>
      <aside className="h-full w-full max-w-lg overflow-y-auto bg-ink-900 shadow-2xl ring-1 ring-ink-800" onClick={(e) => e.stopPropagation()}>
        <header className="sticky top-0 z-10 border-b border-ink-800 bg-ink-900/95 px-5 py-4 backdrop-blur">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs text-ink-500">
                <span>Ticket #{ticket.id}</span>
                <PriorityBadge priority={ticket.priority} />
                <span>{ticket.category.replace("_", " ")}</span>
                <span className="capitalize">· {ticket.status}</span>
              </div>
              <h2 className="mt-1 text-lg font-semibold leading-snug">{ticket.title}</h2>
            </div>
            <button onClick={onClose} className="text-xl leading-none text-ink-500 hover:text-ink-100" aria-label="Close">
              ×
            </button>
          </div>
        </header>
        <div className="space-y-5 px-5 py-4">
          {ticket.scamTargeted && (
            <div className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-200 ring-1 ring-red-500/40">
              🚨 Someone posted a scam-labeled message aimed at {ticket.author.displayName} (a reply or mention). Reach them before they act on it.
              {scams.length > 0 && (
                <div className="mt-2 space-y-2">
                  {scams.map((m, i) => (
                    <div key={m.id} className="rounded-md bg-ink-950/50 px-2.5 py-2 text-ink-100 ring-1 ring-red-500/30">
                      <div className="mb-0.5 flex items-center gap-2 text-[11px] text-red-200/80">
                        <ProfileName author={m.author} onOpen={onOpenAuthor} className="font-semibold text-red-200" />
                        <span>· {timeAgo(m.createdAt)}</span>
                      </div>
                      <div className="whitespace-pre-wrap break-words">{m.content}</div>
                      {m.analysis?.rationale && <div className="mt-1 text-xs italic text-ink-500">{m.analysis.rationale}</div>}
                      {/* Timeout or ban the poster right here, once per poster (under their last scam message). No Helper option. */}
                      {act && !scams.slice(i + 1).some((n) => n.author.id === m.author.id) && (
                        <div className="mt-2">
                          <ModPanel author={m.author} actions={actions} isAdmin={isAdmin} act={act} kinds={["timeout", "ban"]} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {ticket.engineer ? (
            <section className="space-y-2 rounded-lg bg-sky-500/5 p-3 ring-1 ring-sky-500/30">
              <div className="text-xs font-semibold text-sky-200">🛠 From an /engineer conversation · started {timeAgo(ticket.engineer.requestedAt)}</div>
              <p className="text-sm leading-relaxed text-ink-200">{ticket.summary}</p>
              {ticket.engineer.details && <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-100">{ticket.engineer.details}</p>}
              <div className="text-xs text-ink-300">Project: {ticket.engineer.project || "not provided"}</div>
              <div className="flex flex-wrap gap-2 text-xs">
                {ticket.engineer.threadUrl && (
                  <AppLink
                    url={ticket.engineer.threadUrl}
                    onClick={joinThread}
                    title="Open the thread in the Discord app"
                    className="rounded-md px-2 py-1 text-sky-200 ring-1 ring-sky-400/40 hover:bg-sky-500/10"
                    fallbackClassName="px-1 py-1 text-ink-500 hover:text-ink-300 hover:underline"
                  >
                    Open the conversation ↗
                  </AppLink>
                )}
              </div>
            </section>
          ) : (
            <p className="text-sm leading-relaxed text-ink-300">{ticket.summary}</p>
          )}

          {ticket.selfServe?.help && <SelfServeSection selfServe={ticket.selfServe} />}
          {ticket.author.org && <SameOrg ticket={ticket} tickets={tickets} onOpenTicket={onOpenTicket} />}

          <div className="flex flex-wrap gap-2">
            {ticket.discordThreadId && ticket.threadUrl ? (
              // Opens the thread in the Discord app (discord://), not the website.
              <span className="flex items-center gap-2 text-xs">
                <AppLink
                  url={ticket.threadUrl}
                  onClick={joinThread}
                  title="Open the thread in the Discord app"
                  className="rounded-md bg-emerald-500/10 px-2.5 py-1.5 text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/20"
                >
                  ✓ Thread open in Discord ↗
                </AppLink>
              </span>
            ) : ticket.discordThreadId ? (
              <span className="rounded-md bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-300 ring-1 ring-emerald-500/30">✓ Thread open in Discord</span>
            ) : (
              <Button variant="primary" disabled={!isAdmin || requested} onClick={openThread}>
                {requested ? "Opening thread…" : "Open ticket thread in Discord"}
              </Button>
            )}
            {ticket.linear && (
              <span className="flex items-center gap-2 text-xs">
                <AppLink
                  url={ticket.linear.url}
                  className="rounded-md bg-indigo-500/10 px-2.5 py-1.5 font-medium text-indigo-200 ring-1 ring-indigo-400/30 hover:bg-indigo-500/20"
                  title="Linear issue for this ticket, in the Linear app. Status syncs both ways."
                >
                  ◆ {ticket.linear.identifier} in Linear ↗
                </AppLink>
              </span>
            )}
            {!ticket.linear && linear && (
              <Button
                disabled={!isAdmin || creatingIssue}
                onClick={createIssue}
                title={
                  !isAdmin
                    ? "Sign in as a moderator first"
                    : linear.assignee
                      ? `Create a Linear issue for this ticket, assigned to ${linear.assignee}`
                      : "Create a Linear issue for this ticket (unassigned: connect Linear in the Admin panel to have it assigned to you)"
                }
              >
                {creatingIssue ? "Creating issue…" : linear.assignee ? "◆ Create Linear issue (assign to me)" : "◆ Create Linear issue"}
              </Button>
            )}
            {ticket.status !== "resolved" && (
              <Button disabled={!isAdmin} onClick={() => setStatus("resolved")}>
                Resolve
              </Button>
            )}
            {ticket.status === "suggested" && (
              <Button variant="ghost" disabled={!isAdmin} onClick={() => setStatus("dismissed")}>
                Dismiss suggestion
              </Button>
            )}
          </div>

          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-500">
              From <ProfileName author={ticket.author} onOpen={onOpenAuthor} className="hover:text-ink-100" />
            </h3>
            <ul className="space-y-2">
              {messages.map((m) => (
                <li key={m.id} className="rounded-lg bg-ink-850 p-3 text-sm ring-1 ring-ink-800">
                  <div className="mb-1 flex items-center gap-2 text-[11px] text-ink-500">
                    {/* Each message names its author: a merged ticket can hold other people's messages. */}
                    <ProfileName author={m.author} onOpen={onOpenAuthor} className="font-medium text-ink-300" />
                    <span>{timeAgo(m.createdAt)}</span>
                  </div>
                  {m.deletedAt ? <HistoryLink msg={m} onOpen={onOpenHistory} /> : m.content}
                  {!m.deletedAt && m.revisions > 0 && <HistoryLink msg={m} onOpen={onOpenHistory} className="ml-1" />}
                </li>
              ))}
            </ul>
          </section>

          {thread}

          <section>
            <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-500">
              Community answers <AnswerState state={ticket.answerState} />
            </h3>
            {replies.length === 0 ? (
              <p className="text-xs text-ink-500">Nobody has answered yet.</p>
            ) : (
              <div className="space-y-2">
                {replies.map((r) => {
                  const v = VERDICT[r.verdict] ?? VERDICT.unsure!;
                  return (
                    <div key={r.id} className={cx("rounded-lg bg-ink-850 p-3 text-sm ring-1", r.verdict === "incorrect" ? "ring-amber-500/40" : "ring-ink-800")}>
                      <div className="mb-1 flex items-center gap-2 text-[11px] text-ink-500">
                        <ProfileName author={r.message.author} onOpen={onOpenAuthor} className="font-medium text-ink-300" />
                        <span>{timeAgo(r.message.createdAt)}</span>
                        <span className={cx("ml-auto rounded px-1.5 py-0.5 text-[10px] font-semibold", v.className)}>{v.label}</span>
                      </div>
                      {r.message.content}
                      {r.explanation && <div className="mt-2 border-t border-ink-800 pt-2 text-xs text-ink-300">{r.explanation}</div>}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <ReplyAssist key={ticket.id} ticketId={ticket.id} isAdmin={isAdmin} />
        </div>
      </aside>
    </div>
  );
}
