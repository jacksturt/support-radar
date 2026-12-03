import type {
  AuthorDTO,
  SnapshotDTO,
  ChannelDTO,
  IncidentDTO,
  MessageDTO,
  ModActionDTO,
  SimRunDTO,
  StatsDTO,
  TicketDTO,
} from "@radar/shared/dto";
import { useEffect, useReducer, useState } from "react";
import { api, API_URL } from "./api";

const FEED_LIMIT = 300;

export type State = {
  ready: boolean;
  connected: boolean;
  channels: ChannelDTO[];
  /** channelId -> messages, oldest first */
  feeds: Record<string, MessageDTO[]>;
  loadedChannels: Record<string, boolean>;
  tickets: Record<number, TicketDTO>;
  authors: Record<string, AuthorDTO>;
  incidents: Record<number, IncidentDTO>;
  modActions: Record<number, ModActionDTO>;
  sim: SimRunDTO | null;
  stats: StatsDTO | null;
  scenarios: SnapshotDTO["scenarios"];
  /** Bumped on message and ticket events; tabs that fetch their own data (Helpers, Trends) refetch on change. */
  version: number;
  /** Message ids that arrived live this session (for the flash animation). */
  fresh: Record<number, true>;
  /** Bumped by every snapshot load; a resync clears the feeds, so the open channel reloads. */
  epoch: number;
};

type Action =
  | { type: "snapshot"; data: SnapshotDTO; tickets: TicketDTO[]; authors: AuthorDTO[]; modActions: ModActionDTO[]; sim: SimRunDTO | null }
  | { type: "connected"; value: boolean }
  | { type: "channelMessages"; channelId: string; messages: MessageDTO[] }
  | { type: "message"; data: MessageDTO }
  | { type: "ticket"; data: TicketDTO }
  | { type: "author"; data: AuthorDTO }
  | { type: "incident"; data: IncidentDTO }
  | { type: "channels"; data: ChannelDTO[] }
  | { type: "mod_action"; data: ModActionDTO }
  | { type: "sim"; data: SimRunDTO }
  | { type: "stats"; data: StatsDTO };

const byId = <T extends { id: number | string }>(items: T[]) => Object.fromEntries(items.map((i) => [i.id, i]));

function upsertMessage(list: MessageDTO[] = [], msg: MessageDTO): MessageDTO[] {
  const i = list.findIndex((m) => m.id === msg.id);
  if (i >= 0) {
    const next = list.slice();
    next[i] = msg;
    return next;
  }
  const next = [...list, msg].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
  return next.length > FEED_LIMIT ? next.slice(-FEED_LIMIT) : next;
}

function reducer(s: State, a: Action): State {
  switch (a.type) {
    case "snapshot":
      return {
        ...s,
        ready: true,
        channels: a.data.channels,
        stats: a.data.stats,
        scenarios: a.data.scenarios,
        incidents: byId(a.data.incidents),
        tickets: byId(a.tickets),
        authors: byId(a.authors),
        modActions: byId(a.modActions),
        sim: a.sim,
        // A resync replaces everything: feeds reload on demand from the API.
        feeds: {},
        loadedChannels: {},
        epoch: s.epoch + 1,
        version: s.version + 1,
      };
    case "connected":
      return { ...s, connected: a.value };
    case "channelMessages": {
      const merged = a.messages.reduce(upsertMessage, s.feeds[a.channelId] ?? []);
      return { ...s, feeds: { ...s.feeds, [a.channelId]: merged }, loadedChannels: { ...s.loadedChannels, [a.channelId]: true } };
    }
    case "message": {
      const existed = s.feeds[a.data.channelId]?.some((m) => m.id === a.data.id);
      return {
        ...s,
        feeds: { ...s.feeds, [a.data.channelId]: upsertMessage(s.feeds[a.data.channelId], a.data) },
        authors: a.data.author.risk > 0 ? { ...s.authors, [a.data.author.id]: a.data.author } : s.authors,
        fresh: existed ? s.fresh : { ...s.fresh, [a.data.id]: true },
        version: s.version + 1,
      };
    }
    case "ticket":
      return { ...s, tickets: { ...s.tickets, [a.data.id]: a.data }, version: s.version + 1 };
    case "author":
      return { ...s, authors: { ...s.authors, [a.data.id]: a.data } };
    case "incident":
      return { ...s, incidents: { ...s.incidents, [a.data.id]: a.data } };
    case "channels":
      return { ...s, channels: a.data };
    case "mod_action":
      return { ...s, modActions: { ...s.modActions, [a.data.id]: a.data } };
    case "sim":
      return { ...s, sim: a.data };
    case "stats":
      return { ...s, stats: a.data };
  }
}

const initial: State = {
  ready: false,
  connected: false,
  channels: [],
  feeds: {},
  loadedChannels: {},
  tickets: {},
  authors: {},
  incidents: {},
  modActions: {},
  sim: null,
  stats: null,
  scenarios: [],
  version: 0,
  fresh: {},
  epoch: 0,
};

/**
 * Loads a snapshot, then opens the SSE stream from the snapshot's event id so
 * nothing that happens in between is lost. Reconnects resume from the last
 * event seen (?since=), and the API replays the gap, or asks for a resync when
 * the gap is too big to replay.
 */
export function useRadar() {
  const [state, dispatch] = useReducer(reducer, initial);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let source: EventSource | null = null;
    let statsTimer: ReturnType<typeof setInterval>;
    // Reconnection is handled here rather than left to EventSource: when a
    // reconnect attempt fails outright (offline, DNS, a cross-origin network
    // error) Chrome closes the EventSource for good and never retries.
    let lastId = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const SILENCE_MS = 45_000; // the API pings every 20s
    // While a resync reloads the snapshot, live events are held here and
    // applied afterwards, so the (older) snapshot can't overwrite them.
    let held: Action[] | null = null;
    const apply = (a: Action) => (held ? held.push(a) : dispatch(a));

    const loadSnapshot = async () => {
      const data = await api<SnapshotDTO>("/api/snapshot");
      const [tickets, authors, modActions, sim] = await Promise.all([
        api<TicketDTO[]>("/api/tickets?status=suggested,open,resolved,dismissed"),
        api<AuthorDTO[]>("/api/authors/risky"),
        api<ModActionDTO[]>("/api/mod-actions"),
        api<SimRunDTO | null>("/api/sim/latest"),
      ]);
      return { type: "snapshot", data, tickets, authors, modActions, sim } as const;
    };
    // The API sends `resync` instead of a replay when this tab is too far
    // behind (MAX_REPLAY in apps/api/src/stream.ts): reload everything.
    const resync = async () => {
      if (held) return;
      held = [];
      try {
        const snap = await loadSnapshot();
        if (cancelled) return;
        dispatch(snap);
      } catch {
        // Keep what we have; the next reconnect will try again.
      } finally {
        const queued = held ?? [];
        held = null;
        queued.forEach(dispatch);
      }
    };

    const reconnectSoon = (delay: number) => {
      source?.close();
      source = null;
      dispatch({ type: "connected", value: false });
      clearTimeout(watchdog);
      clearTimeout(retry);
      retry = setTimeout(connect, delay);
    };
    const feedWatchdog = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => reconnectSoon(0), SILENCE_MS);
    };
    function connect() {
      if (cancelled) return;
      // Resume from the last event seen; the API replays everything after it.
      const es = new EventSource(`${API_URL}/api/stream?since=${lastId}`);
      source = es;
      feedWatchdog(); // also covers an attempt that hangs without opening or failing
      es.onopen = () => {
        attempt = 0;
        dispatch({ type: "connected", value: true });
        feedWatchdog();
      };
      es.onerror = () => {
        if (source !== es) return;
        // Wait 1s, 2s, 4s… up to 15s between attempts.
        reconnectSoon(Math.min(15_000, 1000 * 2 ** attempt++));
      };
      es.addEventListener("ping", feedWatchdog);
      const on = <T extends Action["type"]>(name: T) =>
        es.addEventListener(name, (e) => {
          const ev = e as MessageEvent;
          if (/^\d+$/.test(ev.lastEventId)) lastId = Math.max(lastId, Number(ev.lastEventId));
          feedWatchdog();
          apply({ type: name, data: JSON.parse(ev.data) } as Action);
        });
      on("message");
      on("ticket");
      on("author");
      on("incident");
      on("channels");
      on("mod_action");
      on("sim");
      es.addEventListener("resync", (e) => {
        const ev = e as MessageEvent;
        if (/^\d+$/.test(ev.lastEventId)) lastId = Math.max(lastId, Number(ev.lastEventId));
        feedWatchdog();
        void resync();
      });
    }
    // Back online: retry now instead of waiting out the backoff.
    const onOnline = () => {
      if (!source || source.readyState !== EventSource.OPEN) reconnectSoon(0);
    };

    (async () => {
      try {
        const snap = await loadSnapshot();
        if (cancelled) return;
        dispatch(snap);

        lastId = snap.data.lastEventId;
        connect();
        window.addEventListener("online", onOnline);

        statsTimer = setInterval(() => {
          api<StatsDTO>("/api/stats").then((d) => dispatch({ type: "stats", data: d })).catch(() => {});
        }, 10_000);
      } catch (err) {
        if (!cancelled) setError(`Can't reach the API at ${API_URL}: ${(err as Error).message}`);
      }
    })();

    return () => {
      cancelled = true;
      source?.close();
      clearInterval(statsTimer);
      clearTimeout(retry);
      clearTimeout(watchdog);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  const loadChannel = async (channelId: string) => {
    if (state.loadedChannels[channelId]) return;
    const messages = await api<MessageDTO[]>(`/api/messages?channel=${channelId}&limit=100`);
    dispatch({ type: "channelMessages", channelId, messages });
  };

  return { state, error, loadChannel };
}
