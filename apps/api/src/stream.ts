// SSE fan-out. Each API replica holds one LISTEN connection, hydrates each
// event once, and writes it to every browser connected to that replica. Any
// replica can serve any client because Postgres is the bus, so the API scales
// horizontally with no sticky sessions.
import { db, listen, schema, type EventType, type RadarEvent } from "@radar/shared";
import type { StreamEvents } from "@radar/shared/dto";
import { asc, gt } from "drizzle-orm";
import {
  authorById,
  channelList,
  incidentById,
  messageById,
  modActionById,
  simRunById,
  ticketById,
} from "./hydrate.js";

export type Outgoing = { id: number; event: keyof StreamEvents; data: unknown };

const MAX_REPLAY = 2000;

async function hydrate(type: EventType, refId: string): Promise<Omit<Outgoing, "id"> | null> {
  switch (type) {
    case "message.created":
    case "message.updated":
    case "message.deleted":
    case "analysis.done": {
      const data = await messageById(Number(refId));
      return data && { event: "message", data };
    }
    case "author.changed": {
      const data = await authorById(refId);
      return data && { event: "author", data };
    }
    case "ticket.changed": {
      const data = await ticketById(Number(refId));
      return data && { event: "ticket", data };
    }
    case "incident.changed": {
      const data = await incidentById(Number(refId));
      return data && { event: "incident", data };
    }
    case "channel.changed":
      return { event: "channels", data: await channelList() };
    case "mod_action.requested":
    case "mod_action.changed": {
      const data = await modActionById(Number(refId));
      return data && { event: "mod_action", data };
    }
    case "sim.requested":
    case "sim.changed": {
      const data = await simRunById(Number(refId));
      return data && { event: "sim", data };
    }
  }
}

type Client = {
  send: (msg: Outgoing) => void;
  /** Live events queue here until the client's replay has caught up. */
  pending: Outgoing[] | null;
  replayedThrough: number;
};

const clients = new Set<Client>();

// Hydrate sequentially so clients see events in commit order.
let chain = Promise.resolve();
function onEvent(e: RadarEvent) {
  chain = chain.then(async () => {
    try {
      const out = await hydrate(e.type, e.refId);
      if (!out) return;
      const msg = { id: e.id, ...out };
      for (const c of clients) {
        if (c.pending) c.pending.push(msg);
        else if (msg.id > c.replayedThrough) c.send(msg);
      }
    } catch (err) {
      console.error(`[stream] failed to hydrate ${e.type} ${e.refId}:`, (err as Error).message);
    }
  });
}

export function startHub() {
  listen(onEvent, { label: "api" });
}

export function clientCount() {
  return clients.size;
}

/**
 * Register a client, replay everything after `since` from the outbox, then
 * switch to live. Events with the same ref are collapsed to their latest state
 * (a message created then analyzed is sent once, fully hydrated).
 */
export async function subscribe(since: number | null, send: (msg: Outgoing) => void): Promise<() => void> {
  const client: Client = { send, pending: [], replayedThrough: since ?? 0 };
  clients.add(client);

  if (since != null) {
    const rows = await db
      .select()
      .from(schema.events)
      .where(gt(schema.events.id, since))
      .orderBy(asc(schema.events.id))
      .limit(MAX_REPLAY);
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const group = r.type === "analysis.done" ? "message" : r.type.split(".")[0];
      const key = `${group}:${r.refId}`;
      latest.delete(key); // re-insert to keep commit order of the last change
      latest.set(key, r);
    }
    for (const r of latest.values()) {
      const out = await hydrate(r.type as EventType, r.refId);
      if (out) send({ id: r.id, ...out });
      client.replayedThrough = Math.max(client.replayedThrough, r.id);
    }
  }

  const queued = client.pending ?? [];
  client.pending = null;
  for (const msg of queued) if (msg.id > client.replayedThrough) send(msg);

  return () => clients.delete(client);
}
