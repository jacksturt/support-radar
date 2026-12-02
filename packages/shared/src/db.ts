import "./env.js";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { requireEnv } from "./env.js";
import * as schema from "./schema.js";

export const pool = new pg.Pool({
  connectionString: requireEnv("DATABASE_URL"),
  max: Number(process.env.PG_POOL_MAX) || 10,
});
pool.on("error", (err) => console.error("[pg] idle client error", err.message));

export const db = drizzle(pool, { schema });
export type DB = typeof db;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
