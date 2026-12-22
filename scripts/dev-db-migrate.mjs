// Apply the Drizzle migrations in ./drizzle to the LOCAL dev database started
// by scripts/dev-db.sh. Refuses to run against anything that is not localhost,
// so it can never touch the production Neon database by accident.
//
//   npm run devdb:migrate
import { neonConfig, Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import ws from "ws";

const url = process.env.DATABASE_URL ?? "postgres://tnt@localhost:54329/tnt_dev";
const proxy = process.env.NEON_LOCAL_WS_PROXY ?? "localhost:54330/v1";

const host = new URL(url).hostname;
if (host !== "localhost" && host !== "127.0.0.1") {
  console.error(`Refusing to migrate: ${host} is not a local database.`);
  process.exit(1);
}

if (typeof globalThis.WebSocket === "undefined") neonConfig.webSocketConstructor = ws;
neonConfig.wsProxy = (h, p) => `${proxy}?address=${h}:${p}`;
neonConfig.useSecureWebSocket = false;
neonConfig.pipelineTLS = false;
neonConfig.pipelineConnect = false;

const pool = new Pool({ connectionString: url, max: 1 });
try {
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  console.log("Local dev database migrated.");
} finally {
  await pool.end();
}
