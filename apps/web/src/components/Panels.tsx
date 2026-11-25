import type { AuthorDTO, ChannelDTO, MessageDTO, ModActionDTO, TicketDTO, UnansweredDTO } from "@radar/shared/dto";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Avatar, Button, cx, Empty, LabelChip, PriorityBadge, timeAgo, useTick } from "./ui";
import { ReplyAssist } from "./ReplyAssist";

const PRIORITY_ORDER: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

export function TicketList({ tickets, onOpen }: { tickets: TicketDTO[]; onOpen: (id: number) => void }) {
  useTick();
  const [showClosed, setShowClosed] = useState(false);
  const visible = tickets
    .filter((t) => (showClosed ? t.status === "resolved" || t.status === "dismissed" : t.status === "suggested" || t.status === "open"))
    .sort((a, b) => (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9) || b.updatedAt.localeCompare(a.updatedAt));
  return (
    <div>
      <div className="flex gap-1 px-3 py-2 text-xs">
        {[false, true].map((closed) => (
          <button
            key={String(closed)}
            onClick={() => setShowClosed(closed)}
            className={cx("rounded px-2 py-1", showClosed === closed ? "bg-ink-800 text-ink-100" : "text-ink-500 hover:text-ink-300")}
          >
            {closed ? "Closed" : "Active"}
          </button>
        ))}
      </div>
      {visible.length === 0 && <Empty>{showClosed ? "No closed tickets." : "No tickets yet. They appear when someone asks for help."}</Empty>}
      {visible.map((t) => (
        <button key={t.id} onClick={() => onOpen(t.id)} className="block w-full border-b border-ink-800/70 px-3 py-2.5 text-left hover:bg-ink-850">
          <div className="flex items-center gap-2">
            <PriorityBadge priority={t.priority} />
            <span className="truncate text-sm font-medium">{t.title}</span>
          </div>
          <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-500">
            <span>#{t.id}</span>
            <span>{t.category.replace("_", " ")}</span>
            <span>·</span>
            <span className="text-ink-300">{t.author.displayName}</span>
            <span>·</span>
            <span>{timeAgo(t.updatedAt)}</span>
            {t.messageIds.length > 1 && <span>· {t.messageIds.length} msgs</span>}
            {t.status === "open" && <span className="ml-auto text-emerald-400">● thread open</span>}
          </div>
        </button>
      ))}
    </div>
  );
}

export function BadActors({ authors, isAdmin, onError }: { authors: AuthorDTO[]; isAdmin: boolean; onError: (m: string) => void }) {
  const ranked = authors.filter((a) => a.risk >= 1).sort((a, b) => b.risk - a.risk);
  const max = Math.max(50, ...ranked.map((a) => a.risk));
  if (!ranked.length) return <Empty>No one has been flagged. 🎉</Empty>;
  return (
    <div>
      {ranked.map((a) => (
        <div key={a.id} className="border-b border-ink-800/70 px-3 py-3">
          <div className="flex items-center gap-2">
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
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {Object.entries(a.labelCounts)
              .sort((x, y) => y[1] - x[1])
              .map(([l, n]) => (
                <LabelChip key={l} label={l} count={n} />
              ))}
            <Button
              variant="danger"
              className="ml-auto !py-1"
              disabled={!isAdmin}
              title={isAdmin ? "Time this member out in Discord for 10 minutes" : "Admin token required"}
              onClick={() => api(`/api/authors/${a.id}/timeout`, { body: { minutes: 10 }, admin: true }).catch((e) => onError(e.message))}
            >
              Timeout 10m
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function Unanswered({ version, channels, onJump }: { version: number; channels: ChannelDTO[]; onJump: (channelId: string) => void }) {
  const [items, setItems] = useState<UnansweredDTO[] | null>(null);
  useEffect(() => {
    const load = () => api<UnansweredDTO[]>("/api/unanswered").then(setItems).catch(() => {});
    const debounce = setTimeout(load, 1500);
    const poll = setInterval(load, 30_000);
    return () => {
      clearTimeout(debounce);
      clearInterval(poll);
    };
  }, [version]);
  const name = (id: string) => channels.find((c) => c.id === id)?.name ?? "unknown";
  if (!items) return <Empty>Loading…</Empty>;
  if (!items.length) return <Empty>Everyone who asked for help has had a reply.</Empty>;
  return (
    <div>
      <p className="px-3 pt-2 text-[11px] text-ink-500">Questions with no reply, mention or answer from anyone else, oldest first.</p>
      {items.map(({ message, waitingMinutes }) => (
        <button key={message.id} onClick={() => onJump(message.channelId)} className="block w-full border-b border-ink-800/70 px-3 py-2.5 text-left hover:bg-ink-850">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-medium text-ink-100">{message.author.displayName}</span>
            <span className="text-ink-500">in #{name(message.channelId)}</span>
            <span className={cx("ml-auto font-semibold tabular-nums", waitingMinutes >= 15 ? "text-red-300" : waitingMinutes >= 5 ? "text-amber-300" : "text-ink-300")}>
              waiting {waitingMinutes}m
            </span>
          </div>
          <div className="mt-1 line-clamp-2 text-sm text-ink-300">{message.content}</div>
        </button>
      ))}
    </div>
  );
}

export function AuditLog({ actions, authors }: { actions: ModActionDTO[]; authors: Record<string, AuthorDTO> }) {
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
              <span className="text-ink-100">{a.type === "open_thread" ? `Open thread for ticket #${a.ticketId}` : `Timeout ${authors[a.targetAuthorId ?? ""]?.displayName ?? a.targetAuthorId}`}</span>
              <span className="ml-auto text-ink-500">{timeAgo(a.requestedAt)}</span>
            </div>
            {a.result && <div className="mt-0.5 text-ink-500">{a.result}</div>}
          </div>
        ))}
    </div>
  );
}

export function TicketDrawer({
  ticket,
  isAdmin,
  onClose,
  onError,
}: {
  ticket: TicketDTO;
  isAdmin: boolean;
  onClose: () => void;
  onError: (m: string) => void;
}) {
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    api<{ messages: MessageDTO[] }>(`/api/tickets/${ticket.id}`).then((r) => setMessages(r.messages)).catch(() => {});
  }, [ticket.id, ticket.messageIds.length]);

  const setStatus = (status: string) => api(`/api/tickets/${ticket.id}/status`, { body: { status }, admin: true }).catch((e) => onError(e.message));
  const openThread = () => {
    setRequested(true);
    api(`/api/tickets/${ticket.id}/open-thread`, { method: "POST", admin: true }).catch((e) => {
      setRequested(false);
      onError(e.message);
    });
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
          <p className="text-sm leading-relaxed text-ink-300">{ticket.summary}</p>

          <div className="flex flex-wrap gap-2">
            {ticket.discordThreadId ? (
              <span className="rounded-md bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-300 ring-1 ring-emerald-500/30">✓ Thread open in Discord</span>
            ) : (
              <Button variant="primary" disabled={!isAdmin || requested} onClick={openThread}>
                {requested ? "Opening thread…" : "Open ticket thread in Discord"}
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
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-500">From {ticket.author.displayName}</h3>
            <div className="space-y-2">
              {messages.map((m) => (
                <div key={m.id} className="rounded-lg bg-ink-850 p-3 text-sm ring-1 ring-ink-800">
                  <div className="mb-1 text-[11px] text-ink-500">{timeAgo(m.createdAt)}</div>
                  {m.deletedAt ? <i className="text-ink-500">deleted</i> : m.content}
                </div>
              ))}
            </div>
          </section>

          <ReplyAssist key={ticket.id} ticketId={ticket.id} isAdmin={isAdmin} />
        </div>
      </aside>
    </div>
  );
}
