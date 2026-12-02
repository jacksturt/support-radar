// Browser notifications for the person on call: incidents, urgent tickets,
// scams aimed at someone, wrong answers, engineer requests and newly flagged
// members. Fired from state transitions in the store, so anything that arrives
// on the stream (live or replayed) can notify; a snapshot load never does.
//
// These need the dashboard open (a background tab is fine). Notifications with
// the tab closed need Web Push: a service worker, a push subscription stored
// server side, and a sender listening to the outbox. See docs/decisions.md.
import type { AuthorDTO, IncidentDTO, ModActionDTO, TicketDTO } from "@radar/shared/dto";
import { decayedRisk, FLAG_THRESHOLD, LABEL_INFO, type Label } from "@radar/shared/taxonomy";
import { useEffect, useRef, useState } from "react";
import type { State } from "./store";

export const NOTIFY_KINDS = {
  incident: { label: "Possible incidents", hint: "3+ people reporting the same kind of problem" },
  urgent: { label: "Urgent tickets", hint: "A ticket opened or raised to urgent" },
  scam: { label: "Scams aimed at someone", hint: "A scam reply or mention aimed at a person asking for help" },
  engineer: { label: "Engineer requests", hint: "Someone used /engineer" },
  escalated: { label: "Docs didn't help", hint: "Someone clicked \"I still need help\" on the docs the bot sent" },
  wrong: { label: "Possibly wrong answers", hint: "A community answer the checker graded incorrect" },
  flagged: { label: "Bad actors", hint: "Someone new gets marked (scam, spam, insults…), someone's risk goes back over the flag threshold, or a banned member rejoins" },
} as const;
export type NotifyKind = keyof typeof NOTIFY_KINDS;
export type NotifyPrefs = { enabled: boolean } & Record<NotifyKind, boolean>;

const KEY = "radar.notify";
const DEFAULTS: NotifyPrefs = { enabled: false, incident: true, urgent: true, scam: true, engineer: true, escalated: true, wrong: true, flagged: true };

function load(): NotifyPrefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

export const notificationsSupported = () => typeof window !== "undefined" && "Notification" in window;

/** Per-viewer preferences, remembered in this browser. */
export function useNotifyPrefs() {
  const [prefs, setPrefs] = useState<NotifyPrefs>(load);
  const [permission, setPermission] = useState(() => (notificationsSupported() ? Notification.permission : "denied"));
  const update = (next: Partial<NotifyPrefs>) =>
    setPrefs((p) => {
      const merged = { ...p, ...next };
      try {
        localStorage.setItem(KEY, JSON.stringify(merged));
      } catch {
        // storage unavailable: prefs last for this session
      }
      return merged;
    });
  const enable = async () => {
    if (!notificationsSupported()) return;
    const result = await Notification.requestPermission();
    setPermission(result);
    update({ enabled: result === "granted" });
  };
  return { prefs, permission, update, enable };
}

export type Notice = { kind: NotifyKind; title: string; body: string; tag: string; open: { ticketId?: number; authorId?: string } };

const labelName = (l: string) => LABEL_INFO[l as Label]?.name ?? l;

const active = (t: TicketDTO) => t.status === "suggested" || t.status === "open";

/** What changed between two states that someone on call would want to know about. Pure, for testing. */
type Watched = Pick<State, "tickets" | "incidents" | "authors"> & { modActions?: Record<number, ModActionDTO> };

export function noticesBetween(prev: Watched, next: Watched): Notice[] {
  const out: Notice[] = [];
  for (const i of Object.values(next.incidents) as IncidentDTO[]) {
    const was = prev.incidents[i.id];
    if (i.status === "active" && was?.status !== "active")
      out.push({ kind: "incident", title: `Possible incident: ${i.category.replace("_", " ")}`, body: `${i.authorCount} people reported ${i.category} problems within minutes`, tag: `incident-${i.id}`, open: {} });
  }
  for (const t of Object.values(next.tickets) as TicketDTO[]) {
    if (!active(t)) continue;
    const was = prev.tickets[t.id];
    const who = t.author.displayName;
    if (t.priority === "urgent" && was?.priority !== "urgent")
      out.push({ kind: "urgent", title: `Urgent: ${t.title}`, body: `${who} · ticket #${t.id}`, tag: `ticket-${t.id}-urgent`, open: { ticketId: t.id } });
    if (t.scamTargeted && !was?.scamTargeted)
      out.push({ kind: "scam", title: `🚨 Scam aimed at ${who}`, body: `On “${t.title}”. Reach them before they act on it.`, tag: `ticket-${t.id}-scam`, open: { ticketId: t.id } });
    if (t.engineer && !was?.engineer)
      out.push({ kind: "engineer", title: `🛠 ${who} asked for an engineer`, body: t.title, tag: `ticket-${t.id}-engineer`, open: { ticketId: t.id } });
    if (t.selfServe?.state === "escalated" && was?.selfServe?.state !== "escalated")
      out.push({ kind: "escalated", title: `🙋 ${who} still needs help`, body: `The docs didn't solve “${t.title}”`, tag: `ticket-${t.id}-escalated`, open: { ticketId: t.id } });
    if (t.answerState === "wrong_answer" && was?.answerState !== "wrong_answer")
      out.push({ kind: "wrong", title: `⚠️ Possibly wrong answer`, body: `On “${t.title}” from ${who}`, tag: `ticket-${t.id}-wrong`, open: { ticketId: t.id } });
  }
  for (const a of Object.values(next.authors) as AuthorDTO[]) {
    const was = prev.authors[a.id];
    // Only a new mark (risk went up) can notify; decay and renames never do. "Before" is
    // their previous risk decayed to now, so someone flagged last week who cooled off and
    // offends again counts as crossing the threshold again, even though the store's
    // `flagged` was never updated as they decayed.
    const before = was ? decayedRisk(was.risk, was.riskAt, Date.parse(a.riskAt)) : 0;
    if (a.risk <= before + 0.5) continue;
    const labels = Object.keys(a.labelCounts).map((l) => labelName(l)).join(", ");
    if (before < 1)
      out.push({ kind: "flagged", title: `⚑ ${a.displayName} marked${labels ? `: ${labels}` : ""}`, body: `New bad actor · risk ${a.risk.toFixed(0)}`, tag: `author-${a.id}-flagged`, open: { authorId: a.id } });
    else if (a.flagged && before < FLAG_THRESHOLD)
      out.push({ kind: "flagged", title: `⚑ ${a.displayName} over the flag threshold`, body: `Risk ${before.toFixed(0)} → ${a.risk.toFixed(0)}`, tag: `author-${a.id}-flagged`, open: { authorId: a.id } });
  }
  // A member banned from the dashboard came back (the bot records it on join).
  for (const m of Object.values(next.modActions ?? {}) as ModActionDTO[]) {
    if (m.type !== "rejoin" || prev.modActions?.[m.id] || !m.targetAuthorId) continue;
    const name = next.authors[m.targetAuthorId]?.displayName ?? m.targetAuthorId;
    out.push({ kind: "flagged", title: `⛔ ${name} rejoined after a ban`, body: m.result ?? "They were banned from the dashboard before", tag: `author-${m.targetAuthorId}-rejoin-${m.id}`, open: { authorId: m.targetAuthorId } });
  }
  return out;
}

/**
 * Watch the store and notify on transitions. The first state after each
 * snapshot load (initial or resync) is the baseline, so loading the page
 * never replays old news.
 */
export function useNotifications(state: State, prefs: NotifyPrefs, onOpen: (n: Notice) => void) {
  const prev = useRef<Watched | null>(null);
  const epoch = useRef(-1);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;

  useEffect(() => {
    if (!state.ready) return;
    const next = { tickets: state.tickets, incidents: state.incidents, authors: state.authors, modActions: state.modActions };
    const baseline = epoch.current !== state.epoch || !prev.current;
    const before = prev.current;
    prev.current = next;
    epoch.current = state.epoch;
    if (baseline || !before || !prefs.enabled || !notificationsSupported() || Notification.permission !== "granted") return;
    for (const n of noticesBetween(before, next)) {
      if (!prefs[n.kind]) continue;
      // The tag makes several open tabs (or a repeat) replace one notification instead of stacking.
      const note = new Notification(n.title, { body: n.body, tag: n.tag });
      note.onclick = () => {
        window.focus();
        openRef.current(n);
        note.close();
      };
    }
  }, [state.ready, state.epoch, state.tickets, state.incidents, state.authors, state.modActions, prefs]);
}
