// SSE fan-out. Each API replica holds one LISTEN connection, hydrates each
// event once, and writes it to every browser connected to that replica. Any
// replica can serve any client because Postgres is the bus, so the API scales
// horizontally with no sticky sessions.
import { db, listen, schema, type EventType, type RadarEvent } from "@radar/shared";
import type { StreamEvents } from "@radar/shared/dto";
import { asc, desc, gt } from "drizzle-orm";
import {
  authorById,
  channelList,
  incidentById,
  publicMessageById,
  modActionById,
  simRunById,
  ticketById,
} from "./hydrate.js";

export type Outgoing = { id: number; event: keyof StreamEvents; data: unknown };

/**
 * A client further behind than this isn't replayed event by event: it's told to
 * resync (reload the snapshot) instead, which is cheaper than hydrating
 * thousands of rows and can't silently drop the tail. Overridable for tests;
 * must stay well above REPLAY_OVERLAP, or every reconnect would resync.
 */
const MAX_REPLAY = Number(process.env.REPLAY_MAX) || 2000;
/**
 * Event ids come from a sequence, so they're assigned at INSERT, but NOTIFY is
 * delivered at COMMIT. Two concurrent transactions can therefore commit in the
 * opposite order to their ids (281 commits after 282). A client that saw 282
 * and reconnects with Last-Event-ID: 282 would never be sent 281. Replaying
 * from a little before the requested id closes that gap; re-sent frames are
 * harmless because the browser upserts everything by id. Concurrent writers
 * (analyzer x3, API, simulator) keep the out-of-order window to a handful of
 * ids, so 100 is a wide margin.
 */
const REPLAY_OVERLAP = 100;

async function hydrate(type: EventType, refId: string): Promise<Omit<Outgoing, "id"> | null> {
  switch (type) {
    case "message.created":
    case "message.updated":
    case "message.deleted":
    case "analysis.done": {
      // The stream is public: ticket-thread messages are left out (moderators poll GET /api/messages for them).
      const data = await publicMessageById(Number(refId));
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
  /** Live events queue here while the client's replay is running; null once it's live. */
  pending: Outgoing[] | null;
  /**
   * Ids of every outbox row the replay read. Their current state has already
   * been sent, so a NOTIFY for one of them (queued during replay, or still in
   * flight) is skipped. A set, not a high-water mark: a late-committing event
   * with a lower id than the replay's newest must still go out.
   */
  replayed: Set<number>;
};

const clients = new Set<Client>();

// Hydrate one event at a time, in the order Postgres delivers notifications
// (commit order), so frames go out in that order even though hydration is async.
let chain = Promise.resolve();
function onEvent(e: RadarEvent) {
  chain = chain.then(async () => {
    try {
      const out = await hydrate(e.type, e.refId);
      if (!out) return;
      const msg = { id: e.id, ...out };
      for (const c of clients) {
        if (c.pending) c.pending.push(msg);
        else if (!c.replayed.has(msg.id)) c.send(msg);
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
 * Register a client, replay from the outbox, then switch to live:
 *   1. Register first, with a pending queue, so live events that arrive while
 *      replay is running are held instead of lost.
 *   2. Replay every row after `since - REPLAY_OVERLAP`, collapsed per object
 *      (a message created then analyzed is sent once, fully hydrated).
 *      More than MAX_REPLAY rows behind: send one `resync` frame instead.
 *   3. Drain the queue, skipping rows the replay already covered, then go live.
 */
export async function subscribe(since: number | null, send: (msg: Outgoing) => void): Promise<() => void> {
  const client: Client = { send, pending: [], replayed: new Set() };
  clients.add(client);

  if (since != null) {
    const rows = await db
      .select()
      .from(schema.events)
      .where(gt(schema.events.id, Math.max(0, since - REPLAY_OVERLAP)))
      .orderBy(asc(schema.events.id))
      .limit(MAX_REPLAY + 1);
    if (rows.length > MAX_REPLAY) {
      // Too far behind to replay. Point the client at the newest event so it
      // resumes from there after reloading its snapshot; everything live from
      // now on still arrives through the pending queue below.
      const [newest] = await db.select({ id: schema.events.id }).from(schema.events).orderBy(desc(schema.events.id)).limit(1);
      send({ id: newest!.id, event: "resync", data: { reason: `more than ${MAX_REPLAY} events behind` } });
      rows.length = 0;
    }
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      client.replayed.add(r.id);
      const group = r.type === "analysis.done" ? "message" : r.type.split(".")[0];
      const key = `${group}:${r.refId}`;
      latest.delete(key); // re-insert to keep commit order of the last change
      latest.set(key, r);
    }
    for (const r of latest.values()) {
      const out = await hydrate(r.type as EventType, r.refId);
      if (out) send({ id: r.id, ...out });
    }
  }

  // Nothing awaits between draining and going live, so no event can slip
  // between the two (Node runs this synchronously).
  const queued = client.pending ?? [];
  client.pending = null;
  for (const msg of queued) if (!client.replayed.has(msg.id)) send(msg);

  return () => clients.delete(client);
}
