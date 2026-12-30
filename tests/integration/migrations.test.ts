import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it } from "vitest";

it("replays all reviewed migrations in a fresh isolated local database and replays safely", async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname!=="127.0.0.1" || url.port!=="55432" || url.pathname!=="/ordyn_local" || url.username!=="ordyn_local") {
    throw new Error("Fresh migration test requires the local administrative connection");
  }
  const admin=new Client({connectionString:url.href});
  await admin.connect();
  const name=`ordyn_migration_${randomUUID().replaceAll("-","")}`;
  if(!/^ordyn_migration_[a-f0-9]{32}$/.test(name)) throw new Error("Invalid temporary database name");
  const identifier=admin.escapeIdentifier(name);
  let created=false;
  let temp:Client|undefined;
  try{
    await admin.query(`CREATE DATABASE ${identifier}`);
    created=true;
    await admin.query(`GRANT CREATE ON DATABASE ${identifier} TO migration_owner`);
    url.pathname=`/${name}`;
    temp=new Client({connectionString:url.href});
    await temp.connect();
    await temp.query("ALTER SCHEMA public OWNER TO migration_owner");
    await temp.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await temp.query("SET ROLE migration_owner");
    const db=drizzle(temp);
    await migrate(db,{migrationsFolder:"drizzle"});
    await migrate(db,{migrationsFolder:"drizzle"});
    const {rows}=await temp.query("SELECT hash FROM drizzle.__drizzle_migrations ORDER BY created_at");
    expect(rows.map(row=>row.hash)).toEqual(readMigrationFiles({migrationsFolder:"drizzle"}).map(migration=>migration.hash));
    const tables=await temp.query("SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
    expect(tables.rows[0].count).toBe(62);
    expect((await temp.query("SELECT count(*)::int AS count FROM published_prices")).rows[0].count).toBe(6);
  }finally{
    await temp?.end();
    if(created) await admin.query(`DROP DATABASE ${identifier}`);
    await admin.end();
  }
},60000);
