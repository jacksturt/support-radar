import type {
  AuthorDTO,
  BootstrapDTO,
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
  scenarios: BootstrapDTO["scenarios"];
  /** Bumped on events that can change the unanswered list. */
  version: number;
  /** Message ids that arrived live this session (for the flash animation). */
  fresh: Record<number, true>;
};

type Action =
  | { type: "bootstrap"; data: BootstrapDTO; tickets: TicketDTO[]; authors: AuthorDTO[]; modActions: ModActionDTO[]; sim: SimRunDTO | null }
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
    case "bootstrap":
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
};

/**
 * Loads a snapshot, then opens the SSE stream from the snapshot's event id so
 * nothing that happens in between is lost. EventSource reconnects on its own
 * and sends Last-Event-ID, which the API uses to replay the gap.
 */
export function useRadar() {
  const [state, dispatch] = useReducer(reducer, initial);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let source: EventSource | null = null;
    let statsTimer: ReturnType<typeof setInterval>;

    (async () => {
      try {
        const data = await api<BootstrapDTO>("/api/bootstrap");
        const [tickets, authors, modActions, sim] = await Promise.all([
          api<TicketDTO[]>("/api/tickets?status=suggested,open,resolved,dismissed"),
          api<AuthorDTO[]>("/api/authors/risky"),
          api<ModActionDTO[]>("/api/mod-actions"),
          api<SimRunDTO | null>("/api/sim/latest"),
        ]);
        if (cancelled) return;
        dispatch({ type: "bootstrap", data, tickets, authors, modActions, sim });

        source = new EventSource(`${API_URL}/api/stream?since=${data.lastEventId}`);
        source.onopen = () => dispatch({ type: "connected", value: true });
        source.onerror = () => dispatch({ type: "connected", value: false });
        const on = <T extends Action["type"]>(name: T) =>
          source!.addEventListener(name, (e) => dispatch({ type: name, data: JSON.parse((e as MessageEvent).data) } as Action));
        on("message");
        on("ticket");
        on("author");
        on("incident");
        on("channels");
        on("mod_action");
        on("sim");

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
    };
  }, []);

  const loadChannel = async (channelId: string) => {
    if (state.loadedChannels[channelId]) return;
    const messages = await api<MessageDTO[]>(`/api/messages?channel=${channelId}&limit=100`);
    dispatch({ type: "channelMessages", channelId, messages });
  };

  return { state, error, loadChannel };
}
