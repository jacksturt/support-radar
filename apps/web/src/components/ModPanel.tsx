// The profile's moderation box: pick one of three actions (timeout, ban, Helper
// role), optionally write the member a message, then Send. The bot carries it
// out; the result streams back as the action's row (and into the Audit tab).
// `kinds` narrows the choices: the ticket drawer's 🚨 scam alert offers only
// timeout and ban against the scam's poster.
import type { AuthorDTO, ModActionDTO } from "@radar/shared/dto";
import { MOD_MESSAGE_MAX, TIMEOUT_MINUTES, timeoutLabel } from "@radar/shared/taxonomy";
import { useState } from "react";
import { type AuthorActionKind, type AuthorActions, BannedChip, latestAction, TimedOutChip, useArmed } from "./Panels";
import { Button, cx } from "./ui";

const CHOICES: { kind: AuthorActionKind; label: string; hint: string }[] = [
  { kind: "timeout", label: "⏱ Timeout", hint: "They can read but not post or react until it ends." },
  { kind: "ban", label: "⛔ Ban", hint: "Removes them from the server until someone unbans them in Discord." },
  { kind: "grant_role", label: "⭐ Helper", hint: "Gives them the Helper role, created the first time." },
];

const PENDING_LABEL: Record<AuthorActionKind, string> = { timeout: "Timing out…", ban: "Banning…", grant_role: "Granting…" };

const ALL_KINDS: AuthorActionKind[] = ["timeout", "ban", "grant_role"];

export function ModPanel({
  author,
  actions,
  isAdmin,
  act,
  kinds = ALL_KINDS,
}: {
  author: AuthorDTO;
  actions: ModActionDTO[];
  isAdmin: boolean;
  act: AuthorActions;
  /** Which actions to offer, in CHOICES order. Default: all three. */
  kinds?: AuthorActionKind[];
}) {
  const choices = CHOICES.filter((c) => kinds.includes(c.kind));
  const [choice, setChoice] = useState<AuthorActionKind | null>(null);
  const [minutes, setMinutes] = useState(10);
  const [message, setMessage] = useState("");
  const [armed, setArmed] = useArmed();

  const latest = (k: AuthorActionKind) => latestAction(actions, k, author.id);
  const ban = latest("ban");
  const grant = latest("grant_role");
  const banned = ban?.status === "done";
  const isHelper = grant?.status === "done";
  // The newest offered action, if it's still with the bot or failed: what the status line reports.
  const newest = kinds
    .map(latest)
    .filter(Boolean)
    .sort((a, b) => b!.id - a!.id)[0];
  const pendingKind = kinds.find(
    (k) => act.isSending(k, author.id) || ["pending", "running"].includes(latest(k)?.status ?? ""),
  );

  const disabledReason = (k: AuthorActionKind) =>
    banned && k !== "ban" ? "They're banned" : k === "ban" && banned ? "Already banned" : k === "grant_role" && isHelper ? "Already a Helper" : null;

  const send = () => {
    if (!choice) return;
    if (choice === "ban" && !armed) return setArmed(true);
    setArmed(false);
    const text = message.trim() || undefined;
    act.request(choice, author.id, choice === "timeout" ? { minutes, message: text } : { message: text });
    setMessage("");
    setChoice(null);
  };

  const sendLabel =
    choice === "timeout"
      ? `Time out for ${timeoutLabel(minutes)}`
      : choice === "ban"
        ? armed
          ? `Confirm: ban ${author.displayName}?`
          : `Ban ${author.displayName}`
        : choice === "grant_role"
          ? "Grant Helper role"
          : "Send";

  return (
    <section aria-label="Moderate" className="rounded-lg bg-ink-900/60 p-3 ring-1 ring-ink-800">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Moderate</h3>
        <span className="ml-auto flex flex-wrap items-center gap-1">
          {banned ? <BannedChip action={ban!} /> : <TimedOutChip action={latest("timeout")} />}
          {isHelper && kinds.includes("grant_role") && (
            <span className="rounded-md bg-teal-500/10 px-2 py-1 text-xs font-medium text-teal-200 ring-1 ring-teal-500/30">⭐ Helper</span>
          )}
        </span>
      </div>

      <div role="radiogroup" aria-label="Action" className={cx("grid gap-1", choices.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
        {choices.map((c) => {
          const why = disabledReason(c.kind);
          return (
            <button
              key={c.kind}
              role="radio"
              aria-checked={choice === c.kind}
              disabled={!isAdmin || !!why}
              title={!isAdmin ? "Admin token required" : (why ?? c.hint)}
              onClick={() => {
                setChoice(choice === c.kind ? null : c.kind);
                setArmed(false);
              }}
              className={cx(
                "rounded-md px-2 py-1.5 text-xs font-medium ring-1 ring-inset transition disabled:cursor-not-allowed disabled:opacity-40",
                choice === c.kind
                  ? c.kind === "grant_role"
                    ? "bg-teal-500/20 text-teal-100 ring-teal-400/60"
                    : "bg-rose-500/20 text-rose-100 ring-rose-400/60"
                  : "bg-ink-800 text-ink-200 ring-ink-700 hover:bg-ink-700",
              )}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      {choice && (
        <div className="mt-2 space-y-2">
          <p className="text-[11px] text-ink-500">{CHOICES.find((c) => c.kind === choice)!.hint}</p>
          {choice === "timeout" && (
            <label className="flex items-center gap-2 text-xs text-ink-300">
              For
              <select
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value))}
                className="rounded-md bg-ink-900 px-2 py-1 text-xs ring-1 ring-ink-700 focus:outline-none focus:ring-brand/60"
              >
                {TIMEOUT_MINUTES.map((m) => (
                  <option key={m} value={m}>
                    {timeoutLabel(m)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block text-xs text-ink-300">
            Message to {author.displayName} <span className="text-ink-500">(optional)</span>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={MOD_MESSAGE_MAX}
              rows={2}
              placeholder={choice === "grant_role" ? "Thanks for all the great answers!" : "Why, and what happens next…"}
              className="mt-1 w-full resize-y rounded-lg bg-ink-900 p-2 text-sm ring-1 ring-ink-800 placeholder:text-ink-500 focus:outline-none focus:ring-brand/60"
            />
          </label>
          <p className="text-[11px] text-ink-500">
            The bot sends it as a direct message (if their DMs are open) and records it as the reason in Discord&apos;s audit log.
          </p>
        </div>
      )}

      <Button
        variant={choice === "grant_role" ? "primary" : choice ? "danger" : "secondary"}
        className={cx("mt-2 w-full", armed && "!bg-rose-600 !text-white")}
        disabled={!isAdmin || !choice || !!pendingKind}
        onClick={send}
      >
        {pendingKind ? PENDING_LABEL[pendingKind] : sendLabel}
      </Button>

      {!pendingKind && newest?.status === "failed" && (
        <p className="mt-1 text-[11px] text-rose-300" title={newest.result ?? undefined}>
          {CHOICES.find((c) => c.kind === newest.type)?.label} failed: {newest.result}
        </p>
      )}
      {!isAdmin && <p className="mt-1 text-[11px] text-ink-500">Unlock with the admin token to moderate.</p>}
    </section>
  );
}
