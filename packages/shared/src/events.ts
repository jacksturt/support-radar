import pg from "pg";
import { db, type DB, type Tx } from "./db.js";
import { requireEnv } from "./env.js";
import { events } from "./schema.js";

export const EVENT_CHANNEL = "radar_events";

export type EventType =
  | "message.created"
  | "message.updated"
  | "message.deleted"
  | "analysis.done"
  | "author.changed"
  | "ticket.changed"
  | "incident.changed"
  | "channel.changed"
  | "mod_action.requested"
  | "mod_action.changed"
  | "sim.requested"
  | "sim.changed";

export type RadarEvent = { id: number; type: EventType; refId: string };

/** Append to the outbox. Pass a transaction to make the event atomic with the write it describes. */
export async function emit(type: EventType, refId: string | number, tx: DB | Tx = db): Promise<void> {
  await tx.insert(events).values({ type, refId: String(refId) });
}

function parse(payload: string | undefined): RadarEvent | null {
  if (!payload) return null;
  const [id, type, ...rest] = payload.split("|");
  if (!id || !type) return null;
  return { id: Number(id), type: type as EventType, refId: rest.join("|") };
}

/**
 * Subscribe to the outbox via LISTEN on a dedicated connection (pooled
 * connections can't hold a LISTEN). Reconnects with backoff; `onReconnect`
 * fires after every reconnect so callers can replay anything missed.
 */
export function listen(
  onEvent: (event: RadarEvent) => void,
  opts: { onReconnect?: () => void; label?: string } = {},
): { close: () => Promise<void> } {
  let client: pg.Client | null = null;
  let closed = false;
  let attempt = 0;
  const label = opts.label ?? "listen";

  const connect = async () => {
    if (closed) return;
    const c = new pg.Client({ connectionString: requireEnv("DATABASE_URL") });
    c.on("notification", (msg) => {
      const event = parse(msg.payload);
      if (event) onEvent(event);
    });
    c.on("error", (err) => {
      console.error(`[${label}] connection error: ${err.message}`);
      void c.end().catch(() => {});
    });
    c.on("end", () => {
      if (closed) return;
      client = null;
      const delay = Math.min(30_000, 500 * 2 ** attempt++);
      console.warn(`[${label}] disconnected, reconnecting in ${delay}ms`);
      setTimeout(() => void connect(), delay);
    });
    try {
      await c.connect();
      await c.query(`LISTEN ${EVENT_CHANNEL}`);
      client = c;
      if (attempt > 0) opts.onReconnect?.();
      attempt = 0;
    } catch (err) {
      console.error(`[${label}] failed to connect: ${(err as Error).message}`);
      // 'end' fires and schedules the retry
      await c.end().catch(() => {});
    }
  };

  void connect();
  return {
    close: async () => {
      closed = true;
      await client?.end().catch(() => {});
    },
  };
}
