// Keep "⛔ Banned" on the dashboard true to Discord. A ban done from the
// dashboard is a mod_actions row; it stops being true when someone unbans the
// member in Discord, or when they rejoin (only possible once unbanned). Both
// record a row (status done, nothing for the bot to run) that the dashboard
// reads as "ban lifted": `unban`, or `rejoin` when a member who was banned
// from the dashboard comes back, which also notifies moderators. On startup the bot also re-checks every
// member the dashboard thinks is banned against Discord's ban list, to catch
// unbans that happened while it was offline.
import { DiscordAPIError, RESTJSONErrorCodes, type Guild } from "discord.js";
import { db, emit, schema } from "@radar/shared";
import { and, desc, eq, inArray } from "drizzle-orm";

const { modActions } = schema;

/** The member's latest ban-or-unban, if it's a ban that went through. */
async function activeBan(authorId: string) {
  const [last] = await db
    .select()
    .from(modActions)
    .where(and(eq(modActions.targetAuthorId, authorId), inArray(modActions.type, ["ban", "unban", "rejoin"])))
    .orderBy(desc(modActions.id))
    .limit(1);
  return last?.type === "ban" && last.status === "done" ? last : null;
}

async function record(type: "unban" | "rejoin", authorId: string, how: string): Promise<number> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(modActions)
      .values({
        type,
        targetAuthorId: authorId,
        status: "done",
        result: how,
        completedAt: new Date(),
        requestedBy: "discord",
        requestedByName: "Discord",
      })
      .returning({ id: modActions.id });
    await emit("mod_action.changed", row!.id, tx);
    return row!.id;
  });
}

/**
 * Record that a dashboard ban no longer holds. Does nothing if the dashboard
 * doesn't think they're banned (bans made in Discord itself aren't tracked).
 */
export async function recordUnban(authorId: string, how: string): Promise<number | null> {
  return (await activeBan(authorId)) ? record("unban", authorId, how) : null;
}

/** A member joined: if they were ever banned from the dashboard, record it (clearing the ban if still shown) so moderators hear about it. */
export async function recordRejoin(authorId: string): Promise<number | null> {
  const [everBanned] = await db
    .select({ id: modActions.id })
    .from(modActions)
    .where(and(eq(modActions.targetAuthorId, authorId), eq(modActions.type, "ban"), eq(modActions.status, "done")))
    .limit(1);
  if (!everBanned) return null;
  return record("rejoin", authorId, (await activeBan(authorId)) ? "Rejoined the server, so the ban was lifted in Discord" : "Rejoined the server after being banned");
}

/** Startup check: anyone the dashboard shows as banned who isn't on Discord's ban list any more. */
export async function reconcileBans(guild: Guild): Promise<void> {
  const bans = await db
    .selectDistinct({ authorId: modActions.targetAuthorId })
    .from(modActions)
    .where(and(eq(modActions.type, "ban"), eq(modActions.status, "done")));
  let lifted = 0;
  for (const { authorId } of bans) {
    if (!authorId || !(await activeBan(authorId))) continue;
    try {
      await guild.bans.fetch({ user: authorId, force: true });
    } catch (err) {
      if (err instanceof DiscordAPIError && err.code === RESTJSONErrorCodes.UnknownBan) {
        if (await recordUnban(authorId, "No longer banned in Discord (found when the bot restarted)")) lifted++;
      } else console.error(`[bans] couldn't check ${authorId}:`, (err as Error).message);
    }
  }
  console.log(`[bans] checked ${bans.length} dashboard bans against Discord; ${lifted} lifted`);
}
