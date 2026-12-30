import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadEnvFile } from "node:process";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";

const { Client } = pg;
loadEnvFile(".env");
const admin = new URL(process.env.DATABASE_URL ?? "");
if (admin.protocol !== "postgresql:" || admin.hostname !== "127.0.0.1" ||
    admin.port !== "55432" || admin.pathname !== "/ordyn_local" ||
    admin.username !== "ordyn_local" || admin.search) {
  throw new Error("Local setup requires the dedicated Ordyn development PostgreSQL");
}
const roles = ["migration_owner", "auth_runtime", "business_runtime", "client_runtime", "job_claim", "job_runtime", "billing_resolver", "retention_backup"];
const environments = ["dev", "test"];
const databaseFor = (environment) => environment === "dev" ? "ordyn_local" : "ordyn_test";
const loginFor = (environment, role) => `ordyn_${environment}_${role}`;
const secretsPath = ".env.database.local";

if (!existsSync(secretsPath)) {
  const entries = [];
  for (const environment of environments) {
    for (const role of roles) {
      const url = new URL(admin);
      url.pathname = `/${databaseFor(environment)}`;
      url.username = loginFor(environment, role);
      url.password = randomBytes(24).toString("hex");
      entries.push(`ORDYN_${environment.toUpperCase()}_${role.toUpperCase()}_URL=${url.href}`);
    }
  }
  writeFileSync(secretsPath, entries.join("\n")+"\n", { flag: "wx" });
}
const secrets = Object.fromEntries(readFileSync(secretsPath,"utf8").trim().split(/\r?\n/).map((line) => {
  const separator = line.indexOf("=");
  return [line.slice(0,separator),line.slice(separator+1)];
}));
async function connect(url, run) {
  const client = new Client({ connectionString: url.href, connectionTimeoutMillis: 10000 });
  await client.connect();
  try { return await run(client); } finally { await client.end(); }
}
async function roleExists(client, role) {
  return (await client.query("SELECT 1 FROM pg_roles WHERE rolname=$1",[role])).rowCount > 0;
}
await connect(admin, async (client) => {
  for (const role of roles) {
    if (!await roleExists(client,role)) await client.query(`CREATE ROLE ${client.escapeIdentifier(role)} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`);
    const { rows } = await client.query("SELECT rolcanlogin,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=$1",[role]);
    if (Object.values(rows[0]).some(Boolean)) throw new Error(`Unsafe existing group role: ${role}`);
    for (const environment of environments) {
      const login = loginFor(environment,role);
      const url = new URL(secrets[`ORDYN_${environment.toUpperCase()}_${role.toUpperCase()}_URL`]);
      if (url.hostname!==admin.hostname || url.port!==admin.port || url.pathname!==`/${databaseFor(environment)}` || url.username!==login || !/^[a-f0-9]{48}$/.test(url.password)) {
        throw new Error("Invalid local role connection configuration");
      }
      if (!await roleExists(client,login)) {
        await client.query(`CREATE ROLE ${client.escapeIdentifier(login)} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD ${client.escapeLiteral(url.password)}`);
      }
      const roleFlags = await client.query("SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=$1",[login]);
      if (Object.values(roleFlags.rows[0]).some(Boolean)) throw new Error(`Unsafe existing login role: ${login}`);
      await client.query(`GRANT ${client.escapeIdentifier(role)} TO ${client.escapeIdentifier(login)}`);
      const memberships = await client.query("SELECT parent.rolname FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid JOIN pg_roles child ON child.oid=m.member WHERE child.rolname=$1",[login]);
      if (memberships.rows.length!==1 || memberships.rows[0].rolname!==role) throw new Error(`Unexpected role membership: ${login}`);
    }
  }
  if (!(await client.query("SELECT 1 FROM pg_database WHERE datname='ordyn_test'")).rowCount) {
    await client.query("CREATE DATABASE ordyn_test");
  }
  for (const environment of environments) {
    const database = client.escapeIdentifier(databaseFor(environment));
    await client.query(`REVOKE CONNECT ON DATABASE ${database} FROM PUBLIC`);
    await client.query(`GRANT CONNECT ON DATABASE ${database} TO ${roles.map((role)=>client.escapeIdentifier(loginFor(environment,role))).join(", ")}`);
    await client.query(`GRANT CREATE ON DATABASE ${database} TO migration_owner`);
  }
});

for (const environment of environments) {
  const adminTarget = new URL(admin);
  adminTarget.pathname = `/${databaseFor(environment)}`;
  await connect(adminTarget, async (client) => {
    await client.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await client.query("GRANT USAGE, CREATE ON SCHEMA public TO migration_owner WITH GRANT OPTION");
    // Runtime grants can be administered by the migration owner, while PUBLIC
    // has no CREATE privilege. The owner must own the schema to revoke/grant.
    await client.query("ALTER SCHEMA public OWNER TO migration_owner");
  });
  const migrationUrl = new URL(secrets[`ORDYN_${environment.toUpperCase()}_MIGRATION_OWNER_URL`]);
  await connect(migrationUrl, async (client) => {
    await client.query("SET ROLE migration_owner");
    try {
      const existing = await client.query("SELECT to_regclass('drizzle.__drizzle_migrations') AS history");
      if (existing.rows[0].history) {
        const { rows } = await client.query("SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY created_at");
        const migrations = readMigrationFiles({ migrationsFolder:"drizzle" });
        if (rows.length>migrations.length || rows.some((row,index)=>row.hash!==migrations[index].hash || Number(row.created_at)!==migrations[index].folderMillis)) {
          throw new Error("Applied migration history differs from the versioned files");
        }
      }
      await migrate(drizzle(client), { migrationsFolder: "drizzle" });
    } catch (error) {
      const cause = error.cause;
      console.error("Migration failed:", cause?.message ?? error.message, cause?.position ?? "", cause?.where ?? "");
      throw new Error("Local migration did not complete", { cause: error });
    }
    await client.query("RESET ROLE");
  });
  console.log(`Migrations applied to ${databaseFor(environment)}`);
}
