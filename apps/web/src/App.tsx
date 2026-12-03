import type { IncidentDTO, SimRunDTO, StatsDTO } from "@radar/shared/dto";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, discordSignInUrl, getToken, setToken, takeSignInFromUrl, type AuthConfig, type Moderator } from "./api";
import { Feed } from "./components/Feed";
import { AuthorProfile } from "./components/AuthorProfile";
import { MessageHistory } from "./components/MessageHistory";
import { Helpers, Trends } from "./components/Insights";
import { AuditLog, BadActors, TicketDrawer, TicketList, Unanswered, useAuthorActions } from "./components/Panels";
import { TicketThread } from "./components/TicketThread";
import { Button, cx, timeAgo } from "./components/ui";
import { NOTIFY_KINDS, notificationsSupported, useNotifications, useNotifyPrefs, type NotifyKind } from "./notify";
import { useRadar } from "./store";

type Tab = "tickets" | "actors" | "helpers" | "unanswered" | "trends" | "audit";

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex flex-col">
      <span className={cx("text-sm font-semibold tabular-nums", tone)}>{value}</span>
      <span className="text-[10px] uppercase tracking-wider text-ink-500">{label}</span>
    </div>
  );
}

function StatsStrip({ stats, mobile }: { stats: StatsDTO | null; mobile?: boolean }) {
  if (!stats) return null;
  const s = stats.avgSentiment;
  return (
    <div
      className={
        mobile
          ? "flex items-center gap-5 overflow-x-auto border-b border-ink-800 bg-ink-900 px-4 py-2 md:hidden [&>*]:shrink-0"
          : "hidden items-center gap-6 md:flex"
      }
    >
      <Stat label="msgs / min" value={stats.messagesPerMinute.toFixed(1)} />
      <Stat label="mood (1h)" value={s == null ? "–" : s > 0.15 ? "😊 " + s.toFixed(2) : s < -0.15 ? "😠 " + s.toFixed(2) : "😐 " + s.toFixed(2)} tone={s != null && s < -0.15 ? "text-amber-300" : undefined} />
      <Stat label="open tickets" value={String(stats.openTickets)} />
      <Stat label="flagged" value={String(stats.flaggedAuthors)} tone={stats.flaggedAuthors ? "text-rose-300" : undefined} />
      <Stat label="AI spend today" value={`$${stats.llmSpentToday.toFixed(3)} / $${stats.llmBudget.toFixed(2)}`} tone={stats.llmSpentToday >= stats.llmBudget ? "text-red-300" : undefined} />
    </div>
  );
}

function IncidentBanner({ incidents, isAdmin, onError }: { incidents: IncidentDTO[]; isAdmin: boolean; onError: (m: string) => void }) {
  if (!incidents.length) return null;
  return (
    <div className="space-y-px">
      {incidents.map((i) => (
        <div key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-gradient-to-r from-red-600/30 to-red-600/10 px-4 py-2 text-sm ring-1 ring-inset ring-red-500/30">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
          </span>
          <span className="font-semibold text-red-100">Possible incident: {i.category.replace("_", " ")}</span>
          <span className="text-xs text-red-200/80 sm:text-sm">
            {i.authorCount} people reported {i.category} problems within minutes · {i.ticketIds.length} tickets · started {timeAgo(i.startedAt)}
          </span>
          <Button
            variant="ghost"
            className="ml-auto"
            disabled={!isAdmin}
            onClick={() => api(`/api/incidents/${i.id}/resolve`, { method: "POST", admin: true }).catch((e) => onError(e.message))}
          >
            Mark resolved
          </Button>
        </div>
      ))}
    </div>
  );
}

/** 🔔 in the header: turn browser notifications on and pick what to hear about. Per viewer, remembered in this browser. */
function NotifyMenu({ notify }: { notify: ReturnType<typeof useNotifyPrefs> }) {
  const [open, setOpen] = useState(false);
  const { prefs, permission, update, enable } = notify;
  const on = prefs.enabled && permission === "granted";
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className={cx("rounded-md px-2.5 py-1.5 text-xs font-medium ring-1", on ? "text-ink-100 ring-brand/50" : "text-ink-300 ring-ink-700 hover:text-ink-100")}
        aria-label="Notifications"
        aria-expanded={open}
        title={on ? "Notifications on" : "Notifications off"}
      >
        {on ? "🔔" : "🔕"}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label="Notification settings" className="fixed inset-x-4 top-14 z-50 space-y-2 rounded-lg sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-72 bg-ink-900 p-3 text-xs shadow-2xl ring-1 ring-ink-700">
            <div className="font-semibold text-ink-100">Notifications</div>
            {!notificationsSupported() ? (
              <p className="text-ink-500">This browser doesn&apos;t support notifications.</p>
            ) : permission === "denied" ? (
              <p className="text-amber-300">Notifications are blocked for this site. Allow them in your browser&apos;s site settings, then reload.</p>
            ) : on ? (
              <Button variant="ghost" className="!px-0" onClick={() => update({ enabled: false })}>
                Turn off
              </Button>
            ) : (
              <Button variant="primary" onClick={() => (permission === "granted" ? update({ enabled: true }) : enable())}>
                Turn on notifications
              </Button>
            )}
            <div className="space-y-1.5 border-t border-ink-800 pt-2">
              {(Object.keys(NOTIFY_KINDS) as NotifyKind[]).map((k) => (
                <label key={k} className="flex items-start gap-2" title={NOTIFY_KINDS[k].hint}>
                  <input type="checkbox" className="mt-0.5 accent-[var(--color-brand)]" checked={prefs[k]} onChange={(e) => update({ [k]: e.target.checked })} />
                  <span>
                    <span className="text-ink-100">{NOTIFY_KINDS[k].label}</span>
                    <span className="block text-[10px] text-ink-500">{NOTIFY_KINDS[k].hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="text-[10px] text-ink-500">Works while this dashboard is open, even in a background tab. Saved in this browser only.</p>
          </div>
        </>
      )}
    </div>
  );
}

function AdminDrawer({
  open,
  onClose,
  moderator,
  onSignedIn,
  config,
  scenarios,
  sim,
  onError,
}: {
  open: boolean;
  onClose: () => void;
  moderator: Moderator | null;
  onSignedIn: (m: Moderator | null) => void;
  config: AuthConfig | null;
  scenarios: { id: string; name: string; description: string }[];
  sim: SimRunDTO | null;
  onError: (m: string) => void;
}) {
  const [value, setValue] = useState("");
  const [checking, setChecking] = useState(false);
  const discord = config ? config.discord : null;
  if (!open) return null;
  const connectLinear = () =>
    api<{ url: string }>("/api/auth/linear/start", { body: { return: window.location.origin }, admin: true }).then(
      (r) => window.location.assign(r.url),
      (e) => onError((e as Error).message),
    );
  const disconnectLinear = () =>
    api("/api/auth/linear", { method: "DELETE", admin: true }).then(
      () => onSignedIn(moderator ? { ...moderator, linear: null } : null),
      (e) => onError((e as Error).message),
    );
  const isAdmin = moderator !== null;
  const running = sim && (sim.status === "pending" || sim.status === "running");

  const save = async () => {
    setChecking(true);
    setToken(value.trim());
    try {
      const r = await api<{ moderator: Moderator }>("/api/admin/check", { method: "POST", admin: true });
      onSignedIn(r.moderator);
      setValue("");
    } catch (e) {
      setToken("");
      onSignedIn(null);
      onError((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={onClose}>
      <aside className="h-full w-full max-w-sm space-y-6 overflow-y-auto bg-ink-900 p-5 ring-1 ring-ink-800" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Admin</h2>
          <button onClick={onClose} className="text-xl text-ink-500 hover:text-ink-100" aria-label="Close">
            ×
          </button>
        </div>

        <section className="space-y-2" aria-label="Moderator sign-in">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-500">Moderator</h3>
          {moderator ? (
            <div className="flex items-center gap-2 rounded-md bg-ink-850 p-2.5 ring-1 ring-ink-800">
              {moderator.avatar ? <img src={moderator.avatar} alt="" className="h-7 w-7 rounded-full" /> : <span className="grid h-7 w-7 place-items-center rounded-full bg-ink-700 text-xs">🔑</span>}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">Signed in as {moderator.name}</div>
                <div className="text-[11px] text-ink-500">{moderator.via === "discord" ? "via Discord · actions are logged under your name" : "via the shared admin token"}</div>
              </div>
              <Button
                onClick={() => {
                  setToken("");
                  onSignedIn(null);
                }}
              >
                Sign out
              </Button>
            </div>
          ) : null}
          {moderator?.via === "discord" && config?.linearLogin && (
            <div className="flex items-center gap-2 rounded-md bg-ink-850 p-2.5 text-xs ring-1 ring-ink-800" aria-label="Linear account">
              <span className="text-indigo-300">◆</span>
              {moderator.linear ? (
                <>
                  <span className="min-w-0 flex-1 truncate">Linear: {moderator.linear.name} · issues you create are assigned to you</span>
                  <Button variant="ghost" onClick={disconnectLinear}>
                    Disconnect
                  </Button>
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1 text-ink-400">Connect Linear so issues you create are assigned to you</span>
                  <Button onClick={connectLinear}>Connect Linear</Button>
                </>
              )}
            </div>
          )}
          {!moderator && (
            <>
              {discord && (
                <a href={discordSignInUrl()} className="flex items-center justify-center gap-2 rounded-md bg-[#5865F2] px-3 py-2 text-sm font-medium text-white hover:bg-[#4752c4]">
                  Sign in with Discord
                </a>
              )}
              <p className="text-[11px] text-ink-500">
                {discord
                  ? "For the server's moderators (Administrator, Manage Server or Timeout Members). Unlocks ticket threads, timeouts, reply assist and the simulator; anyone can watch the feed without it."
                  : "Discord sign-in isn't set up in this environment. Use the admin token below. Anyone can watch the feed without signing in."}
              </p>
            </>
          )}
          {!moderator && (
            <details open={discord === false} className="text-xs">
              <summary className="cursor-pointer text-ink-500 hover:text-ink-300">Use the admin token instead</summary>
              <div className="mt-2 flex gap-2">
                <input
                  type="password"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder="ADMIN_TOKEN"
                  className="min-w-0 flex-1 rounded-md bg-ink-850 px-2.5 py-1.5 text-sm ring-1 ring-ink-700 focus:outline-none focus:ring-brand/60"
                />
                <Button variant="primary" onClick={save} disabled={checking}>
                  {checking ? "…" : "Save"}
                </Button>
              </div>
            </details>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-500">Simulator</h3>
          <p className="text-[11px] text-ink-500">Persona bots act out a scenario in the Discord server. Messages flow back through the real pipeline.</p>
          {sim && (
            <div className="rounded-md bg-ink-850 p-2.5 text-xs ring-1 ring-ink-800">
              <div className="flex justify-between">
                <span>{scenarios.find((s) => s.id === sim.scenario)?.name ?? sim.scenario}</span>
                <span className={cx(sim.status === "failed" ? "text-red-300" : sim.status === "done" ? "text-emerald-300" : "text-amber-300")}>{sim.status}</span>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded bg-ink-700">
                <div className="h-full bg-brand transition-all" style={{ width: `${sim.total ? (sim.progress / sim.total) * 100 : 0}%` }} />
              </div>
              {sim.error && <div className="mt-1 text-red-300">{sim.error}</div>}
            </div>
          )}
          {scenarios.map((s) => (
            <button
              key={s.id}
              disabled={!isAdmin || Boolean(running)}
              onClick={() => api("/api/sim/run", { body: { scenario: s.id }, admin: true }).catch((e) => onError(e.message))}
              className="block w-full rounded-md bg-ink-850 p-3 text-left ring-1 ring-ink-800 transition hover:ring-brand/50 disabled:opacity-40"
            >
              <div className="text-sm font-medium">▶ {s.name}</div>
              <div className="mt-0.5 text-[11px] text-ink-500">{s.description}</div>
            </button>
          ))}
        </section>
      </aside>
    </div>
  );
}

export function App() {
  const { state, error, loadChannel } = useRadar();
  const [channelId, setChannelId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("tickets");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const touchX = useRef<number | null>(null);
  // Phones show one pane at a time; md+ shows feed and triage side by side.
  // The URL hash and the pane stay in sync both ways: a link to /#triage works
  // even when the dashboard is already open (only the hash changes, so the page
  // doesn't reload), and switching panes updates the URL for sharing or refresh.
  const [pane, setPaneState] = useState<"feed" | "triage">(() => (location.hash === "#triage" ? "triage" : "feed"));
  const setPane = (p: "feed" | "triage") => {
    setPaneState(p);
    const hash = p === "triage" ? "#triage" : "";
    if (location.hash !== hash) history.replaceState(null, "", `${location.pathname}${location.search}${hash}`);
  };
  useEffect(() => {
    const onHash = () => setPaneState(location.hash === "#triage" ? "triage" : "feed");
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const [ticketId, setTicketId] = useState<number | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<number | null>(null);
  const [adminOpen, setAdminOpen] = useState(false);
  const [moderator, setModerator] = useState<Moderator | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const isAdmin = moderator !== null;
  const [toast, setToast] = useState<string | null>(null);

  const notify = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 4000);
  };
  const memberActions = useAuthorActions(notify);
  const notifyPrefs = useNotifyPrefs();
  useNotifications(state, notifyPrefs.prefs, (n) => {
    // Clear whatever is stacked above the ticket drawer, or the ticket opens hidden behind it.
    setHistoryId(null);
    if (n.open.ticketId) {
      setProfileId(null);
      setTicketId(n.open.ticketId);
    } else if (n.open.authorId) setProfileId(n.open.authorId);
    else setPane("feed");
  });

  // Pick up a Discord sign-in from the URL, then validate the remembered credential once on load.
  useEffect(() => {
    api<AuthConfig>("/api/auth/config").then(setAuthConfig, () => setAuthConfig({ discord: false, linearLogin: false, linear: false }));
    const { error, notice } = takeSignInFromUrl();
    if (error || notice) {
      notify(error ?? notice!);
      setAdminOpen(true);
    }
    if (getToken())
      api<{ moderator: Moderator }>("/api/admin/check", { method: "POST", admin: true }).then(
        (r) => setModerator(r.moderator),
        () => {
          setToken(""); // expired session or rotated token
          setModerator(null);
        },
      );
  }, []);

  // Default to the busiest support channel.
  useEffect(() => {
    if (channelId || !state.channels.length) return;
    const preferred = ["help", "deployments", "general"].map((n) => state.channels.find((c) => c.name === n)).find(Boolean);
    setChannelId((preferred ?? state.channels[0])!.id);
  }, [state.channels, channelId]);

  useEffect(() => {
    if (channelId) loadChannel(channelId).catch((e) => notify(e.message));
  }, [channelId, state.epoch]); // eslint-disable-line react-hooks/exhaustive-deps

  const tickets = useMemo(() => Object.values(state.tickets), [state.tickets]);
  const activeTickets = tickets.filter((t) => t.status === "suggested" || t.status === "open").length;
  const authors = useMemo(() => Object.values(state.authors), [state.authors]);
  const flagged = authors.filter((a) => a.flagged).length;
  const incidents = Object.values(state.incidents).filter((i) => i.status === "active");
  const channel = state.channels.find((c) => c.id === channelId);
  const ticket = ticketId ? state.tickets[ticketId] : null;

  // Unread dots for channels other than the one being viewed.
  const [seen, setSeen] = useState<Record<string, number>>({});
  useEffect(() => {
    if (channelId) setSeen((s) => ({ ...s, [channelId]: state.feeds[channelId]?.length ?? 0 }));
  }, [channelId, state.feeds]);

  if (error) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div>
          <div className="text-4xl">📡</div>
          <p className="mt-3 text-ink-300">{error}</p>
        </div>
      </div>
    );
  }

  const unansweredWrong = tickets.filter((t) => t.answerState === "wrong_answer" && (t.status === "suggested" || t.status === "open")).length;
  // Refetch an open history when its message changes live (another edit, a delete).
  const historyVersion = (id: number) => {
    for (const feed of Object.values(state.feeds)) {
      const m = feed.find((x) => x.id === id);
      if (m) return `${m.editedAt}|${m.deletedAt}|${m.revisions}`;
    }
    return "";
  };
  const jumpToChannel = (id: string) => {
    setChannelId(id);
    setPane("feed");
  };

  const isUnread = (id: string) => (state.feeds[id]?.length ?? 0) > (seen[id] ?? 0) && id !== channelId && Boolean(state.loadedChannels[id]);
  const anyUnread = state.channels.some((c) => isUnread(c.id));
  const channelList = (inDrawer: boolean) => (
    <>
      {state.channels.map((c, i) => {
        const showCategory = c.category && c.category !== state.channels[i - 1]?.category;
        return (
          <div key={c.id} className="contents">
            {showCategory && <div className="px-2 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-ink-500">{c.category}</div>}
            <button
              onClick={() => {
                setChannelId(c.id);
                if (inDrawer) setDrawerOpen(false);
              }}
              className={cx(
                "flex shrink-0 items-center gap-1.5 rounded-md px-2 text-left",
                inDrawer ? "py-2.5 text-base" : "py-1.5 text-sm",
                c.id === channelId ? "bg-ink-800 text-ink-100" : "text-ink-500 hover:bg-ink-850 hover:text-ink-300",
              )}
            >
              <span className="opacity-60">#</span>
              {c.name}
              {isUnread(c.id) && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-brand" />}
            </button>
          </div>
        );
      })}
      {state.ready && !state.channels.length && <p className="p-2 text-xs text-ink-500">Waiting for the bot to report channels…</p>}
    </>
  );

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "tickets", label: "Tickets", count: activeTickets },
    { id: "actors", label: "Bad actors", count: flagged },
    { id: "helpers", label: "Helpers" },
    { id: "unanswered", label: "Unanswered", count: unansweredWrong },
    { id: "trends", label: "Trends" },
    { id: "audit", label: "Audit" },
  ];

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-2 border-b sm:gap-4 border-ink-800 bg-ink-900 px-4 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]">
        <div className="flex items-center gap-2">
          <span className="text-lg">📡</span>
          <span className="whitespace-nowrap font-semibold tracking-tight">Sturt's Station</span>
          <span
            className={cx("ml-1 h-2 w-2 rounded-full", state.connected ? "bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400/70" : "bg-ink-500")}
            title={state.connected ? "Live: streaming from Discord" : "Reconnecting…"}
          />
        </div>
        <div className="flex-1" />
        <StatsStrip stats={state.stats} />
        <NotifyMenu notify={notifyPrefs} />
        <a href="/docs" className="rounded-md px-2.5 py-1.5 text-xs font-medium text-ink-300 ring-1 ring-ink-700 hover:text-ink-100" title="Engineering docs">
          📖<span className="ml-1 hidden sm:inline">Docs</span>
        </a>
        <Button variant={isAdmin ? "secondary" : "primary"} onClick={() => setAdminOpen(true)}>
          {isAdmin ? "⚙ Admin" : "🔑 Admin"}
        </Button>
      </header>

      <StatsStrip stats={state.stats} mobile />

      <IncidentBanner incidents={incidents} isAdmin={isAdmin} onError={notify} />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav className="hidden w-52 shrink-0 flex-col gap-1 overflow-y-auto border-r border-ink-800 bg-ink-900/50 p-2 md:flex">{channelList(false)}</nav>

        {/* Phones: Discord-style channel drawer that slides in from the left. */}
        <div
          className={cx("fixed inset-0 z-30 bg-black/50 transition-opacity md:hidden", drawerOpen ? "opacity-100" : "pointer-events-none opacity-0")}
          onClick={() => setDrawerOpen(false)}
        />
        <nav
          className={cx(
            "fixed inset-y-0 left-0 z-30 flex w-72 max-w-[85vw] flex-col gap-1 overflow-y-auto bg-ink-900 p-2 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-2xl ring-1 ring-ink-800 transition-transform duration-200 md:hidden",
            drawerOpen ? "translate-x-0" : "-translate-x-full",
          )}
          onTouchStart={(e) => (touchX.current = e.touches[0]!.clientX)}
          onTouchEnd={(e) => {
            if (touchX.current != null && touchX.current - e.changedTouches[0]!.clientX > 60) setDrawerOpen(false);
            touchX.current = null;
          }}
          aria-hidden={!drawerOpen}
        >
          <div className="flex items-center gap-2 border-b border-ink-800 px-2 pb-3">
            <span className="text-lg">📡</span>
            <span className="font-semibold tracking-tight">Sturt's Station</span>
          </div>
          {channelList(true)}
        </nav>

        <main
          className={cx(pane === "feed" ? "flex" : "hidden", "min-h-0 min-w-0 flex-1 flex-col md:flex")}
          onTouchStart={(e) => (touchX.current = e.touches[0]!.clientX)}
          onTouchEnd={(e) => {
            // Swipe right from the left edge opens the drawer, like Discord.
            if (touchX.current != null && touchX.current < 32 && e.changedTouches[0]!.clientX - touchX.current > 60) setDrawerOpen(true);
            touchX.current = null;
          }}
        >
          <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2.5 text-sm">
            <button onClick={() => setDrawerOpen(true)} className="relative -ml-1.5 mr-1 rounded-md px-1.5 py-0.5 text-lg leading-none text-ink-300 md:hidden" aria-label="Channels">
              ☰{anyUnread && <span className="absolute right-0 top-0 h-2 w-2 rounded-full bg-brand" />}
            </button>
            <span className="text-ink-500">#</span> <span className="font-semibold">{channel?.name ?? "…"}</span>
          </div>
          <Feed
            messages={channelId ? (state.feeds[channelId] ?? []) : []}
            authors={state.authors}
            fresh={state.fresh}
            loading={!state.ready || Boolean(channelId && !state.loadedChannels[channelId])}
            channelName={channel?.name ?? ""}
            onOpenTicket={setTicketId}
            onOpenHistory={setHistoryId}
            onOpenAuthor={setProfileId}
          />
        </main>

        <aside
          className={cx(
            pane === "triage" ? "flex" : "hidden",
            "min-h-0 flex-1 flex-col bg-ink-900/50 md:flex md:w-96 md:flex-none md:shrink-0 md:border-l md:border-ink-800 xl:w-[30rem]",
          )}
        >
          <div className="flex shrink-0 overflow-x-auto border-b border-ink-800 px-2">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={cx("relative shrink-0 whitespace-nowrap px-2 py-2.5 text-xs font-medium", tab === t.id ? "text-ink-100" : "text-ink-500 hover:text-ink-300")}
              >
                {t.label}
                {t.count ? <span className={cx("ml-1.5 rounded-full px-1.5 text-[10px]", t.id === "actors" ? "bg-rose-500/20 text-rose-300" : "bg-ink-700")}>{t.count}</span> : null}
                {tab === t.id && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded bg-brand" />}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {tab === "tickets" && <TicketList tickets={tickets} onOpen={setTicketId} onOpenAuthor={setProfileId} />}
            {tab === "actors" && <BadActors authors={authors} actions={Object.values(state.modActions)} isAdmin={isAdmin} act={memberActions} onOpen={setProfileId} />}
            {tab === "helpers" && <Helpers version={state.version} actions={Object.values(state.modActions)} isAdmin={isAdmin} onOpen={setProfileId} onError={notify} />}
            {tab === "trends" && <Trends version={state.version} onOpenTicket={setTicketId} />}
            {tab === "unanswered" && (
              <Unanswered version={state.version} channels={state.channels} tickets={tickets} onJump={jumpToChannel} onOpenTicket={setTicketId} onOpenAuthor={setProfileId} />
            )}
            {tab === "audit" && <AuditLog actions={Object.values(state.modActions)} authors={state.authors} onOpenAuthor={setProfileId} />}
          </div>
        </aside>
      </div>

      <nav className="flex shrink-0 border-t border-ink-800 bg-ink-900 pb-[env(safe-area-inset-bottom)] md:hidden">
        {(
          [
            { id: "feed", label: "Feed", icon: "💬", count: 0, alert: false },
            { id: "triage", label: "Triage", icon: "🎫", count: activeTickets, alert: flagged + unansweredWrong > 0 },
          ] as const
        ).map((p) => (
          <button
            key={p.id}
            onClick={() => setPane(p.id)}
            className={cx("relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium", pane === p.id ? "text-ink-100" : "text-ink-500")}
          >
            <span className="text-lg leading-none">{p.icon}</span>
            <span>
              {p.label}
              {p.count ? <span className="ml-1 rounded-full bg-ink-700 px-1.5 text-[10px]">{p.count}</span> : null}
            </span>
            {p.alert && <span className="absolute right-[calc(50%-1.6rem)] top-1.5 h-2 w-2 rounded-full bg-rose-400" />}
            {pane === p.id && <span className="absolute inset-x-8 top-0 h-0.5 rounded bg-brand" />}
          </button>
        ))}
      </nav>

      {ticket && <TicketDrawer
          ticket={ticket}
          tickets={Object.values(state.tickets)}
          onOpenTicket={setTicketId}
          isAdmin={isAdmin}
          linear={authConfig?.linear ? { assignee: moderator?.linear?.name ?? null } : null}
          onClose={() => setTicketId(null)}
          onError={notify}
          // The profile stacks over the ticket (rendered after it), so closing it returns here with any reply draft intact.
          onOpenAuthor={setProfileId}
          covered={Boolean(profileId) || historyId != null}
          onOpenHistory={setHistoryId}
          thread={
            ticket.discordThreadId ? (
              <TicketThread
                ticket={{ ...ticket, discordThreadId: ticket.discordThreadId }}
                isAdmin={isAdmin}
                onOpenAuthor={setProfileId}
                onOpenHistory={setHistoryId}
              />
            ) : null
          }
        />}
      {profileId && (
        <AuthorProfile
          key={profileId}
          authorId={profileId}
          covered={historyId != null}
          live={state.authors[profileId]}
          channels={state.channels}
          actions={Object.values(state.modActions)}
          isAdmin={isAdmin}
          act={memberActions}
          onJump={(id) => {
            setProfileId(null);
            setTicketId(null);
            jumpToChannel(id);
          }}
          onOpenHistory={setHistoryId}
          onClose={() => setProfileId(null)}
        />
      )}
      {historyId != null && (
        <MessageHistory messageId={historyId} version={historyVersion(historyId)} isAdmin={isAdmin} onClose={() => setHistoryId(null)} />
      )}
      <AdminDrawer
        open={adminOpen}
        onClose={() => setAdminOpen(false)}
        moderator={moderator}
        onSignedIn={setModerator}
        config={authConfig}
        scenarios={state.scenarios}
        sim={state.sim}
        onError={notify}
      />
      {toast && <div className="fixed bottom-20 left-1/2 z-50 max-w-[90vw] md:bottom-4 -translate-x-1/2 rounded-lg bg-red-500/90 px-4 py-2 text-sm text-white shadow-xl">{toast}</div>}
    </div>
  );
}
