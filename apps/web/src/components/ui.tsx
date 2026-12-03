import type { AuthorDTO } from "@radar/shared/dto";
import { BEHAVIOR_SIGNALS, LABEL_INFO, type BehaviorSignal, type Label } from "@radar/shared/taxonomy";
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

/** Re-render every `ms` so relative times stay fresh. */
export function useTick(ms = 30_000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

export function Avatar({ author, size = 36 }: { author: AuthorDTO; size?: number }) {
  const initials = author.displayName.slice(0, 2).toUpperCase();
  return author.avatarUrl ? (
    <img src={author.avatarUrl} alt="" width={size} height={size} className="rounded-full shrink-0 bg-ink-800" style={{ width: size, height: size }} />
  ) : (
    <div className="rounded-full shrink-0 bg-ink-700 grid place-items-center text-xs font-semibold text-ink-300" style={{ width: size, height: size }}>
      {initials}
    </div>
  );
}

/**
 * A member's name that opens their profile ("if you can read the name, it links").
 * Uses title, not aria-label, so the name stays the accessible name and a
 * heading around it keeps its text. Inside a stretched-link row, pass
 * "relative z-[1]" so it sits above the row's overlay.
 */
export function ProfileName({ author, onOpen, className }: { author: Pick<AuthorDTO, "id" | "displayName">; onOpen?: (authorId: string) => void; className?: string }) {
  if (!onOpen) return <span className={className}>{author.displayName}</span>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(author.id);
      }}
      title="Open profile"
      className={cx("hover:underline", className)}
    >
      {author.displayName}
    </button>
  );
}

const LABEL_STYLE: Record<Label, string> = {
  toxic: "bg-orange-500/15 text-orange-300 ring-orange-500/30",
  harassment: "bg-orange-600/20 text-orange-200 ring-orange-500/40",
  hate_speech: "bg-red-600/20 text-red-200 ring-red-500/40",
  scam_phishing: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
  spam: "bg-yellow-500/15 text-yellow-200 ring-yellow-500/30",
  self_promo: "bg-amber-500/10 text-amber-200 ring-amber-500/20",
  nsfw: "bg-pink-500/15 text-pink-300 ring-pink-500/30",
  violent_extremism: "bg-red-700/30 text-red-100 ring-red-500/50",
};
const BEHAVIOR_STYLE = "bg-violet-500/15 text-violet-200 ring-violet-500/30";

export function LabelChip({ label, confidence, count }: { label: string; confidence?: number; count?: number }) {
  const info = LABEL_INFO[label as Label] ?? BEHAVIOR_SIGNALS[label as BehaviorSignal];
  return (
    <span
      title={info ? `${info.description}${confidence != null ? ` · ${Math.round(confidence * 100)}% confidence` : ""}` : label}
      className={cx("pop inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset", LABEL_STYLE[label as Label] ?? (label in BEHAVIOR_SIGNALS ? BEHAVIOR_STYLE : "bg-ink-800 text-ink-300 ring-ink-700"))}
    >
      {info?.name ?? label}
      {count != null && count > 1 && <span className="opacity-70">×{count}</span>}
    </span>
  );
}

const INTENT_STYLE: Record<string, string> = {
  question: "text-sky-300",
  bug_report: "text-red-300",
  billing: "text-emerald-300",
  feature_request: "text-violet-300",
  answer: "text-teal-300",
  feedback: "text-ink-300",
  chitchat: "text-ink-500",
  abuse: "text-rose-400",
};

export function IntentTag({ intent }: { intent: string }) {
  return <span className={cx("pop text-[11px] font-medium uppercase tracking-wide", INTENT_STYLE[intent] ?? "text-ink-500")}>{intent.replace("_", " ")}</span>;
}

const PRIORITY_STYLE: Record<string, string> = {
  urgent: "bg-red-500 text-white",
  high: "bg-orange-500/90 text-white",
  medium: "bg-sky-500/20 text-sky-200",
  low: "bg-ink-700 text-ink-300",
};

export function PriorityBadge({ priority }: { priority: string }) {
  return <span className={cx("rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider", PRIORITY_STYLE[priority])}>{priority}</span>;
}

/** -1..1 mapped to red..grey..green */
export function sentimentColor(s: number | null | undefined): string {
  if (s == null) return "var(--color-ink-700)";
  if (s <= -0.5) return "#ef4444";
  if (s <= -0.15) return "#f59e0b";
  if (s < 0.15) return "#6b7385";
  if (s < 0.5) return "#4ade80";
  return "#22c55e";
}

export function Button({
  variant = "secondary",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost" }) {
  return (
    <button
      {...props}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-40 disabled:cursor-not-allowed",
        variant === "primary" && "bg-brand text-ink-950 hover:brightness-110",
        variant === "secondary" && "bg-ink-800 text-ink-100 ring-1 ring-inset ring-ink-700 hover:bg-ink-700",
        variant === "danger" && "bg-red-500/15 text-red-300 ring-1 ring-inset ring-red-500/30 hover:bg-red-500/25",
        variant === "ghost" && "text-ink-300 hover:text-ink-100 hover:bg-ink-800",
        className,
      )}
    />
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-sm text-ink-500">{children}</div>;
}
