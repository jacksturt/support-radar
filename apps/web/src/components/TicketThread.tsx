import type { MessageDTO, TicketDTO } from "@radar/shared/dto";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { DiscordLinks } from "./AppLinks";
import { HistoryLink } from "./MessageHistory";
import { Button, ProfileName, timeAgo } from "./ui";

/** How often an open Thread section re-reads the thread. */
const POLL_MS = 10_000;

/**
 * The ticket's Discord thread, read-only, in the ticket drawer, for signed-in
 * moderators only: a ticket thread can be a private conversation, and the rest
 * of the dashboard is public to watch. The bot stores thread messages (never
 * analyzed) with the thread's id as their channel; the gated
 * GET /api/messages?channel=<thread id> returns them, and the public SSE
 * stream leaves them out. EventSource can't send the moderator's bearer
 * token, so the open section polls instead. See /docs/discord-bot#ticket-threads.
 */
export function TicketThread({
  ticket,
  isAdmin,
  onOpenAuthor,
  onOpenHistory,
}: {
  ticket: TicketDTO & { discordThreadId: string };
  isAdmin: boolean;
  onOpenAuthor?: (authorId: string) => void;
  onOpenHistory: (messageId: number) => void;
}) {
  const threadId = ticket.discordThreadId;
  const [messages, setMessages] = useState<MessageDTO[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setMessages(await api<MessageDTO[]>(`/api/messages?channel=${encodeURIComponent(threadId)}&limit=100`, { admin: true }));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [threadId]);

  useEffect(() => {
    setMessages(null);
    if (!isAdmin) return;
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [isAdmin, load]);

  const refresh = () => {
    setRefreshing(true);
    void load().finally(() => setRefreshing(false));
  };

  const list = messages ?? [];
  return (
    <section aria-label="Thread">
      <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-500">
        Thread {list.length > 0 && <span className="font-normal normal-case tracking-normal">({list.length})</span>}
        {isAdmin && (
          <Button variant="ghost" onClick={refresh} disabled={refreshing} title="Re-read the thread now (it also refreshes every 10 seconds)">
            {refreshing ? "Refreshing…" : "Refresh"}
          </Button>
        )}
        {ticket.threadUrl && (
          <span className="ml-auto">
            {/* Signed in, a click also asks the bot to add this moderator to the thread (SR-101). */}
            <DiscordLinks url={ticket.threadUrl} onClick={isAdmin ? () => void api(`/api/tickets/${ticket.id}/open-thread`, { method: "POST", admin: true }).catch(() => {}) : undefined} />
          </span>
        )}
      </h3>
      {!isAdmin ? (
        <p className="text-xs text-ink-500">Sign in to read the thread. It can be a private conversation, so only moderators see it here.</p>
      ) : failed && !messages ? (
        <p className="text-xs text-ink-500">Couldn't load the thread. Try Refresh.</p>
      ) : list.length === 0 ? (
        <p className="text-xs text-ink-500">{messages ? "No messages in the thread yet. New ones show up here within 10 seconds." : "Loading the thread…"}</p>
      ) : (
        <ol className="space-y-1.5 border-l-2 border-ink-800 pl-3">
          {list.map((m) => (
            <li key={m.id} className="text-sm">
              <div className="flex items-center gap-2 text-[11px] text-ink-500">
                <ProfileName author={m.author} onOpen={onOpenAuthor} className="font-medium text-ink-300" />
                {m.author.isBot && <span className="rounded bg-ink-800 px-1 text-[9px] font-semibold uppercase text-ink-300">bot</span>}
                <span>{timeAgo(m.createdAt)}</span>
              </div>
              {m.deletedAt ? (
                <HistoryLink msg={m} onOpen={onOpenHistory} />
              ) : (
                <div className="whitespace-pre-wrap break-words text-ink-200">
                  {m.content}
                  {m.revisions > 0 || m.editedAt ? <HistoryLink msg={m} onOpen={onOpenHistory} className="ml-1" /> : null}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
