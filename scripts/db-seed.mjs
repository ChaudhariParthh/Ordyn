import { loadEnvFile } from "node:process";
import pg from "pg";
import { createTenantFixture } from "../tests/fixtures/database.ts";

loadEnvFile(".env.database.local");
const url = new URL(process.env.ORDYN_DEV_MIGRATION_OWNER_URL ?? "");
if (url.hostname !== "127.0.0.1" || url.port !== "55432" || url.pathname !== "/ordyn_local") {
  throw new Error("Fixture seed supports only the isolated local development database");
}
const client = new pg.Client({ connectionString: url.href });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SET LOCAL ROLE migration_owner");
  if (!(await client.query("SELECT 1 FROM organizations WHERE slug LIKE 'dev-fixture-%' LIMIT 1")).rowCount) {
    await createTenantFixture(client,"dev-fixture");
  }
  await client.query("COMMIT");
  console.log("Synthetic local development fixture ready");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
