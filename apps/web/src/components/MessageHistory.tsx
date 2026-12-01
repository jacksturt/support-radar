// "(edited)" and "message deleted" → every version of the message, with the
// verdict each version had. Moderators only: it shows deleted text.
import type { MessageDTO, MessageHistoryDTO } from "@radar/shared/dto";
import { useEffect, useState } from "react";
import { api } from "../api";
import { cx, Empty, LabelChip, timeAgo } from "./ui";

/** The clickable "(edited)" / "message deleted" marker used in the feed, profiles and tickets. */
export function HistoryLink({ msg, onOpen, className }: { msg: MessageDTO; onOpen: (id: number) => void; className?: string }) {
  if (!msg.deletedAt && !msg.revisions) return msg.editedAt ? <span className={cx("text-[10px] text-ink-500", className)}>(edited)</span> : null;
  const label = msg.deletedAt ? "message deleted" : `(edited${msg.revisions > 1 ? ` ×${msg.revisions}` : ""})`;
  return (
    <button
      onClick={() => onOpen(msg.id)}
      className={cx(msg.deletedAt ? "text-sm italic" : "text-[10px]", "text-ink-500 underline decoration-dotted underline-offset-2 hover:text-ink-100", className)}
      title="Show every version of this message"
    >
      {label}
    </button>
  );
}

export function MessageHistory({
  messageId,
  version,
  isAdmin,
  onClose,
}: {
  messageId: number;
  /** Changes when the live message changes (another edit, a delete), to refetch. */
  version: string;
  isAdmin: boolean;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<MessageHistoryDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    let live = true;
    api<MessageHistoryDTO>(`/api/messages/${messageId}/history`, { admin: true })
      .then((h) => live && (setHistory(h), setError(null)))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [messageId, version, isAdmin]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const deletedAt = history?.message.deletedAt;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Message history"
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-xl bg-ink-900 shadow-2xl ring-1 ring-ink-700"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="sticky top-0 flex items-center gap-2 border-b border-ink-800 bg-ink-900/95 px-4 py-3 backdrop-blur">
          <h2 className="font-semibold">Message history</h2>
          {history && <span className="text-xs text-ink-500">by {history.message.author.displayName}</span>}
          <button onClick={onClose} className="ml-auto text-xl leading-none text-ink-500 hover:text-ink-100" aria-label="Close">
            ×
          </button>
        </header>
        <div className="space-y-2 p-4">
          {!isAdmin ? (
            <Empty>Earlier versions and deleted text are for moderators. Unlock with your token in the Admin panel.</Empty>
          ) : error ? (
            <Empty>{error}</Empty>
          ) : !history ? (
            <Empty>Loading…</Empty>
          ) : (
            history.versions.map((v, i) => {
              const current = v.replacedAt == null;
              const flagged = v.labels.length > 0;
              return (
                <div
                  key={i}
                  data-version={i + 1}
                  className={cx("rounded-lg p-3 text-sm ring-1", flagged ? "bg-rose-500/5 ring-rose-500/30" : "bg-ink-850 ring-ink-800")}
                >
                  <div className="mb-1 flex flex-wrap items-center gap-x-2 text-[11px] text-ink-500">
                    <span className="font-semibold text-ink-300">
                      {current ? (deletedAt ? "Final version" : "Current") : `Version ${i + 1}`}
                    </span>
                    <span>· posted {timeAgo(v.postedAt)}</span>
                    {v.replacedAt && <span>· edited away {timeAgo(v.replacedAt)}</span>}
                    {current && deletedAt && <span className="font-semibold text-rose-300">· deleted {timeAgo(deletedAt)}</span>}
                  </div>
                  <div className="whitespace-pre-wrap break-words text-ink-100">{v.content || <i className="text-ink-500">(empty)</i>}</div>
                  {flagged && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {v.labels.map((l) => (
                        <LabelChip key={l} label={l} />
                      ))}
                    </div>
                  )}
                  {flagged && v.rationale && <p className="mt-1 text-xs italic text-ink-500">{v.rationale}</p>}
                </div>
              );
            })
          )}
          {history && history.versions.length > 1 && history.versions.slice(0, -1).some((v) => v.labels.length) && (
            <p className="text-[11px] text-rose-300">A flagged version was edited away. Editing or deleting after a flag adds risk to the author.</p>
          )}
        </div>
      </div>
    </div>
  );
}
