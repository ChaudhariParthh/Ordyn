import "server-only";
import { Pool } from "@neondatabase/serverless";
import { drizzle, type NeonDatabase } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";
import { bindScope, type ScopedIdentity } from "./scope";

type NeonTransaction = Parameters<Parameters<NeonDatabase<typeof schema>["transaction"]>[0]>[0];

// A Worker opens a request-local pool and closes the WebSocket on every path.
// Use an explicitly supplied restricted role credential. Neon defaults to WSS.
export async function withNeonTransaction<T>(connectionString: string, identity: ScopedIdentity, work: (transaction: NeonTransaction) => Promise<T>) {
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
