import "server-only";
import { Pool } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import { bindScope, type ScopedIdentity } from "./scope";

type LocalTransaction = Parameters<Parameters<NodePgDatabase<typeof schema>["transaction"]>[0]>[0];

export async function withLocalTransaction<T>(connectionString: string, identity: ScopedIdentity, work: (transaction: LocalTransaction) => Promise<T>) {
  const url = new URL(connectionString);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55432" ||
      !["/ordyn_local","/ordyn_test"].includes(url.pathname)) {
    throw new Error("Local database connection must target the Ordyn development instance");
  }
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000 });
  try {
    const db = drizzle(pool, { schema });
    return await db.transaction(async (transaction) => {
      await bindScope(transaction, identity);
      return work(transaction);
    });
  } finally {
    await pool.end();
  }
}
