import type { MessageDTO, TicketDTO } from "@radar/shared/dto";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { HistoryLink } from "./MessageHistory";
import { Button, ProfileName, timeAgo } from "./ui";

/** How often an open Thread section re-reads the thread. */
const POLL_MS = 10_000;

/**
 * The same place in the Discord app instead of the website: the app registers
 * the discord:// scheme, and discord://-/channels/<guild>/<thread> opens that
 * thread. Without the app installed the click does nothing, so the website
 * link stays next to it.
 */
export function discordAppUrl(webUrl: string): string {
  return webUrl.replace(/^https:\/\/(?:www\.)?discord\.com\//, "discord://-/");
}

/** "Open in Discord ↗" (the app) with "in browser" (discord.com) beside it. */
export function DiscordLinks({ url, label = "Open in Discord ↗" }: { url: string; label?: string }) {
  return (
    <span className="flex items-center gap-2 font-medium normal-case tracking-normal">
      <a href={discordAppUrl(url)} className="text-sky-300 hover:underline" title="Open it in the Discord app">
        {label}
      </a>
      <a href={url} target="_blank" rel="noreferrer" className="font-normal text-ink-500 hover:text-ink-300 hover:underline" title="The same thread on discord.com">
        in browser
      </a>
    </span>
  );
}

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
            <DiscordLinks url={ticket.threadUrl} />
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
