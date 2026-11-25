// Human-in-the-loop reply helper. The AI explains and polishes; the human
// writes. There is deliberately no "generate reply" and no "send" button.
import { diffWords } from "diff";
import { useState } from "react";
import { api } from "../api";
import { Button, cx } from "./ui";

type Point = { kind: "ask" | "check" | "confirm" | "tone"; text: string };
type Freshened = { revised: string; changes: string[] };

const KIND: Record<Point["kind"], { icon: string; label: string }> = {
  ask: { icon: "🎯", label: "What they need" },
  check: { icon: "🔍", label: "Look at" },
  confirm: { icon: "✅", label: "Confirm first" },
  tone: { icon: "💬", label: "Tone" },
};

export function ReplyAssist({ ticketId, isAdmin }: { ticketId: number; isAdmin: boolean }) {
  const [points, setPoints] = useState<Point[] | null>(null);
  const [draft, setDraft] = useState("");
  const [proposal, setProposal] = useState<Freshened | null>(null);
  const [busy, setBusy] = useState<"points" | "freshen" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const run = async <T,>(kind: "points" | "freshen", fn: () => Promise<T>) => {
    setBusy(kind);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const suggest = () =>
    run("points", async () => {
      const res = await api<{ points: Point[] }>(`/api/tickets/${ticketId}/assist/points`, { method: "POST", admin: true });
      setPoints(res.points);
    });

  const freshen = () =>
    run("freshen", async () => {
      setProposal(await api<Freshened>(`/api/tickets/${ticketId}/assist/freshen`, { body: { draft }, admin: true }));
    });

  const copy = async () => {
    await navigator.clipboard.writeText(draft);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-500">Reply assist</h3>
        <span className="text-[10px] text-ink-500">AI helps, you write · nothing is sent automatically</span>
      </div>

      {!isAdmin && <p className="text-xs text-ink-500">Enter the admin token to use reply assist.</p>}

      <div className="rounded-lg bg-ink-900 p-3 ring-1 ring-ink-800">
        {points ? (
          <ul className="space-y-2">
            {points.map((p, i) => (
              <li key={i} className="flex gap-2 text-sm">
                <span title={KIND[p.kind].label}>{KIND[p.kind].icon}</span>
                <span>
                  <span className="mr-1 text-[10px] font-semibold uppercase tracking-wide text-ink-500">{KIND[p.kind].label}</span>
                  {p.text}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-ink-500">Get quick notes on what this person needs, what to check and how to pitch your reply.</p>
        )}
        <Button className="mt-3" onClick={suggest} disabled={!isAdmin || busy !== null}>
          {busy === "points" ? "Thinking…" : points ? "↻ Refresh talking points" : "✨ Suggest talking points"}
        </Button>
      </div>

      <div>
        <textarea
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setProposal(null);
          }}
          rows={5}
          placeholder="Write your reply in your own words…"
          className="w-full resize-y rounded-lg bg-ink-900 p-3 text-sm ring-1 ring-ink-800 placeholder:text-ink-500 focus:outline-none focus:ring-brand/60"
        />
        <div className="mt-2 flex items-center gap-2">
          <Button onClick={freshen} disabled={!isAdmin || busy !== null || draft.trim().length < 10}>
            {busy === "freshen" ? "Polishing…" : "🪄 Freshen up"}
          </Button>
          <Button variant="primary" onClick={copy} disabled={!draft.trim()}>
            {copied ? "Copied ✓" : "Copy reply"}
          </Button>
        </div>
      </div>

      {proposal && (
        <div className="rounded-lg bg-ink-900 p-3 ring-1 ring-brand/30">
          <div className="mb-2 text-xs font-semibold text-ink-300">Suggested edits to your draft</div>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">
            {diffWords(draft, proposal.revised).map((part, i) => (
              <span
                key={i}
                className={cx(part.added && "rounded-sm bg-emerald-500/20 text-emerald-200", part.removed && "rounded-sm bg-red-500/15 text-red-300 line-through")}
              >
                {part.value}
              </span>
            ))}
          </p>
          {proposal.changes.length > 0 && (
            <ul className="mt-2 list-disc pl-4 text-[11px] text-ink-500">
              {proposal.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex gap-2">
            <Button
              variant="primary"
              onClick={() => {
                setDraft(proposal.revised);
                setProposal(null);
              }}
            >
              Accept edits
            </Button>
            <Button variant="ghost" onClick={() => setProposal(null)}>
              Keep mine
            </Button>
          </div>
        </div>
      )}

      {error && <p className="text-xs text-red-300">{error}</p>}
    </section>
  );
}
