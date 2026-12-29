import { neon, neonConfig, Pool, type NeonQueryFunction } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { drizzle as drizzleWs, type NeonDatabase } from "drizzle-orm/neon-serverless";
import ws from "ws";
import * as schema from "./schema";

/**
 * Neon serverless Postgres client wired through Drizzle.
 *
 * `DATABASE_URL` is provisioned by the Neon ↔ Netlify integration.
 * For local dev, pull it from the Neon dashboard into `.env.local`.
 *
 * The connection is lazy: we only call `neon()` on first DB query, which
 * avoids Neon's URL-format check failing at build time when `DATABASE_URL`
 * is a placeholder (e.g. during preview deployments).
 *
 * Two clients live here:
 *
 *   • `db` — Neon's HTTP driver. One round trip per query, no session, so it
 *     CANNOT run an interactive transaction. Everything in the app uses this
 *     except the one path below.
 *   • `withTransaction()` — Neon's WebSocket `Pool` driver, which holds a real
 *     Postgres session. Used only where we must lock, re-check and insert in
 *     one transaction (tour seat allocation — see `src/lib/tours/reserve.ts`).
 *
 * Local development: `scripts/dev-db.sh` runs a throwaway Postgres plus a
 * WebSocket proxy and prints `NEON_LOCAL_WS_PROXY`. When that variable is set,
 * both clients go through the WebSocket driver to that local database (Neon's
 * HTTP endpoint does not exist locally). It is never set on Netlify.
 */

type DrizzleNeonDb = ReturnType<typeof drizzle<typeof schema, NeonQueryFunction<false, false>>>;
type DrizzleTxDb = NeonDatabase<typeof schema>;

/** The transaction handle passed to `withTransaction` callbacks. */
export type Tx = Parameters<Parameters<DrizzleTxDb["transaction"]>[0]>[0];

let cached: DrizzleNeonDb | null = null;
let driverConfigured = false;

function getDatabaseUrl(): string {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set. Add it in Netlify env (or .env.local for dev).");
  }
  return databaseUrl;
}

function localWsProxy(): string | null {
  return process.env.NEON_LOCAL_WS_PROXY?.trim() || null;
}

/** One-time WebSocket driver setup. Safe to call repeatedly. */
function configureWebSocketDriver(): void {
  if (driverConfigured) return;
  driverConfigured = true;

  // Node 22+ has a global WebSocket; older runtimes need the `ws` package.
  if (typeof globalThis.WebSocket === "undefined") {
    neonConfig.webSocketConstructor = ws;
  }

  const proxy = localWsProxy();
  if (proxy) {
    // Plain local Postgres behind scripts/dev-ws-proxy.mjs: no TLS, no
    // password pipelining.
    neonConfig.wsProxy = (host, port) => `${proxy}?address=${host}:${port}`;
    neonConfig.useSecureWebSocket = false;
    neonConfig.pipelineTLS = false;
    neonConfig.pipelineConnect = false;
  }
}

let localPool: Pool | null = null;

function init(): DrizzleNeonDb {
  const databaseUrl = getDatabaseUrl();
  if (localWsProxy()) {
    configureWebSocketDriver();
    localPool = new Pool({ connectionString: databaseUrl, max: 5 });
    // Same query-builder surface as the HTTP client; only `batch()` differs,
    // and nothing in the app uses it.
    return drizzleWs(localPool, { schema }) as unknown as DrizzleNeonDb;
  }
  const sql = neon(databaseUrl);
  return drizzle(sql, { schema });
}

/** Proxy that defers real client creation until first query. */
export const db = new Proxy({} as DrizzleNeonDb, {
  get(_target, prop: keyof DrizzleNeonDb) {
    if (!cached) cached = init();
    const value = cached[prop];
    return typeof value === "function" ? value.bind(cached) : value;
  },
});

/**
 * Run `fn` inside one interactive Postgres transaction (BEGIN … COMMIT, or
 * ROLLBACK if `fn` throws).
 *
 * A fresh single-connection pool is opened for the call and closed afterwards.
 * Serverless functions can be frozen between requests, which silently kills an
 * idle WebSocket; a per-call connection costs a few tens of milliseconds and
 * never hands a dead socket to a customer who is trying to pay.
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  configureWebSocketDriver();
  const pool = new Pool({ connectionString: getDatabaseUrl(), max: 1 });
  try {
    const txDb = drizzleWs(pool, { schema });
    return await txDb.transaction(fn);
  } finally {
    await pool.end().catch(() => {});
  }
}

export { schema };
