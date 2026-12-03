import type { AuthorDTO, MessageDTO } from "@radar/shared/dto";
import { LABEL_THRESHOLD } from "@radar/shared/taxonomy";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { HistoryLink } from "./MessageHistory";
import { Avatar, cx, Empty, IntentTag, LabelChip, ProfileName, sentimentColor, timeAgo, useTick } from "./ui";

function Analysis({ msg }: { msg: MessageDTO }) {
  const a = msg.analysis;
  if (msg.analysisStatus === "pending" || msg.analysisStatus === "processing") {
    return <span className="text-[11px] text-ink-500 animate-pulse">analyzing…</span>;
  }
  if (msg.analysisStatus === "failed") return <span className="text-[11px] text-ink-500">analysis failed</span>;
  if (!a) return null;
  const labels = Object.entries(a.labelConfidence)
    .filter(([, c]) => c >= LABEL_THRESHOLD)
    .sort((x, y) => y[1] - x[1]);
  return (
    <span className="flex flex-wrap items-center gap-1.5" title={a.rationale}>
      <IntentTag intent={a.intent} />
      {labels.map(([l, c]) => (
        <LabelChip key={l} label={l} confidence={c} />
      ))}
      {a.source !== "llm" && (
        <span className="text-[10px] text-ink-500" title="Deterministic pre-filter signals (rate, duplicates, scam patterns)">
          {a.source === "prefilter" ? "⚡ rules" : "⚡ rules + AI"}
        </span>
      )}
    </span>
  );
}

function MessageCard({
  msg,
  author,
  replyTo,
  fresh,
  onOpenTicket,
  onOpenHistory,
  onOpenAuthor,
}: {
  msg: MessageDTO;
  author: AuthorDTO;
  replyTo?: MessageDTO;
  fresh: boolean;
  onOpenTicket: (id: number) => void;
  onOpenHistory: (id: number) => void;
  onOpenAuthor: (authorId: string) => void;
}) {
  const deleted = Boolean(msg.deletedAt);
  return (
    <div className={cx("group relative flex gap-3 px-4 py-2.5 hover:bg-ink-900/60", fresh && "flash-in")}>
      <div className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r" style={{ background: sentimentColor(msg.analysis?.sentiment) }} title={msg.analysis ? `sentiment ${msg.analysis.sentiment.toFixed(2)}` : undefined} />
      {/* Out of the tab order: the name button below is the one keyboard stop per message. */}
      <button onClick={() => onOpenAuthor(author.id)} tabIndex={-1} aria-label={`Open ${author.displayName}'s profile`} title="Open profile" className="shrink-0 self-start rounded-full">
        <Avatar author={author} />
      </button>
      <div className="min-w-0 flex-1">
        {replyTo && (
          <div className="mb-0.5 truncate text-xs text-ink-500">
            ↪ <ProfileName author={replyTo.author} onOpen={onOpenAuthor} className="text-ink-300" /> {replyTo.content.slice(0, 80)}
          </div>
        )}
        <div className="flex items-baseline gap-2">
          <ProfileName author={author} onOpen={onOpenAuthor} className={cx("font-semibold text-sm", author.flagged ? "text-rose-300" : "text-ink-100")} />
          {author.isBot && <span className="rounded bg-indigo-500/80 px-1 text-[9px] font-bold text-white">BOT</span>}
          {author.flagged && (
            <span className="text-[10px] text-rose-400" title={`Risk score ${author.risk}`}>
              ⚑ flagged
            </span>
          )}
          <span className="text-[11px] text-ink-500" title={new Date(msg.createdAt).toLocaleString()}>
            {timeAgo(msg.createdAt)}
          </span>
          {!deleted && <HistoryLink msg={msg} onOpen={onOpenHistory} />}
        </div>
        {deleted ? (
          <div>
            <HistoryLink msg={msg} onOpen={onOpenHistory} />
          </div>
        ) : (
          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-100/90">{msg.content}</div>
        )}
        <div className="mt-1 flex min-h-5 flex-wrap items-center gap-2">
          <Analysis msg={msg} />
          {msg.ticketId && (
            <button onClick={() => onOpenTicket(msg.ticketId!)} className="pop text-[11px] font-medium text-brand hover:underline">
              🎫 ticket #{msg.ticketId}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Feed({
  messages,
  authors,
  fresh,
  loading,
  channelName,
  onOpenTicket,
  onOpenHistory,
  onOpenAuthor,
}: {
  messages: MessageDTO[];
  authors: Record<string, AuthorDTO>;
  fresh: Record<number, true>;
  loading: boolean;
  channelName: string;
  onOpenTicket: (id: number) => void;
  onOpenHistory: (id: number) => void;
  onOpenAuthor: (authorId: string) => void;
}) {
  useTick();
  const scroller = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const lastCount = useRef(messages.length);

  // Stick to the bottom like a chat client unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (pinned) el.scrollTop = el.scrollHeight;
    else if (messages.length > lastCount.current) setUnseen((n) => n + messages.length - lastCount.current);
    lastCount.current = messages.length;
  }, [messages, pinned]);

  useEffect(() => {
    setPinned(true);
    setUnseen(0);
  }, [channelName]);

  const byDiscordId = new Map(messages.map((m) => [m.discordId, m]));

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        className="h-full overflow-y-auto py-2"
        onScroll={(e) => {
          const el = e.currentTarget;
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          setPinned(atBottom);
          if (atBottom) setUnseen(0);
        }}
      >
        {loading ? (
          <Empty>Loading #{channelName}…</Empty>
        ) : messages.length === 0 ? (
          <Empty>No messages in #{channelName} yet. Post something in Discord, or run a scenario from the Admin panel.</Empty>
        ) : (
          messages.map((m) => (
            <MessageCard
              key={m.id}
              msg={m}
              author={authors[m.author.id] ?? m.author}
              replyTo={m.replyToDiscordId ? byDiscordId.get(m.replyToDiscordId) : undefined}
              fresh={Boolean(fresh[m.id])}
              onOpenTicket={onOpenTicket}
              onOpenHistory={onOpenHistory}
              onOpenAuthor={onOpenAuthor}
            />
          ))
        )}
      </div>
      {!pinned && unseen > 0 && (
        <button
          onClick={() => {
            setPinned(true);
            setUnseen(0);
          }}
          className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-brand px-3 py-1 text-xs font-semibold text-ink-950 shadow-lg"
        >
          {unseen} new message{unseen > 1 ? "s" : ""} ↓
        </button>
      )}
    </div>
  );
}
