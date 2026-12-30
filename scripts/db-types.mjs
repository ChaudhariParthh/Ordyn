// SQL migrations own PostgreSQL-specific RLS, grants, deferred constraints and
// triggers. Generate Drizzle's typed query models from the applied local schema.
import { loadEnvFile } from "node:process";
import { mkdirSync, writeFileSync } from "node:fs";
import pg from "pg";

loadEnvFile(".env.database.local");
const url = new URL(process.env.ORDYN_DEV_MIGRATION_OWNER_URL ?? "");
if (url.hostname !== "127.0.0.1" || url.port !== "55432" || url.pathname !== "/ordyn_local") {
  throw new Error("Introspection requires the isolated local development database");
}
const client = new pg.Client({ connectionString: url.href });
const camel = (name) => name.replace(/_([a-z0-9])/g, (_, character) => character.toUpperCase());
const quote = JSON.stringify;
function builder(column) {
  const name = quote(column.name);
  const type = column.type;
  const numeric = /^numeric\((\d+),(\d+)\)$/.exec(type);
  const char = /^character\((\d+)\)$/.exec(type);
  let declaration;
  if (numeric) declaration = `numeric(${name}, { precision: ${numeric[1]}, scale: ${numeric[2]} })`;
  else if (char) declaration = `char(${name}, { length: ${char[1]} })`;
  else if (type === "timestamp with time zone") declaration = `timestamp(${name}, { withTimezone: true, mode: "date" })`;
  else if (type === "date") declaration = `date(${name}, { mode: "string" })`;
  else if (type === "bigint") declaration = `bigint(${name}, { mode: "bigint" })`;
  else if (["text", "uuid", "boolean", "integer", "smallint", "jsonb", "bytea"].includes(type)) declaration = `${type}(${name})`;
  else if (type === "numeric") declaration = `numeric(${name})`;
  else throw new Error(`Unsupported column type ${type}`);
  if (column.default_value !== null) declaration += `.default(sql.raw(${quote(column.default_value)}))`;
  if (column.not_null) declaration += ".notNull()";
  return declaration;
}
await client.connect();
try {
  await client.query("SET ROLE migration_owner");
  const { rows: relations } = await client.query(`
    SELECT c.oid,c.relname AS name,c.relkind,c.relrowsecurity AS rls
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','v') ORDER BY c.relkind,c.relname`);
  const { rows: columns } = await client.query(`
    SELECT a.attrelid AS oid,a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
      a.attnotnull AS not_null,pg_get_expr(d.adbin,d.adrelid) AS default_value
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid=ANY($1::oid[]) AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attrelid,a.attnum`,
    [relations.map(({ oid }) => oid)]);
  const { rows: constraints } = await client.query(`
    SELECT c.conrelid AS oid,c.contype AS kind,c.conname AS name,ref.relname AS target,
      ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,ord)
         JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY k.ord) AS cols,
      ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(num,ord)
         JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num ORDER BY k.ord) AS target_cols,
      c.confdeltype AS delete_action,coalesce(i.indnullsnotdistinct,false) AS nulls_not_distinct
    FROM pg_constraint c LEFT JOIN pg_class ref ON ref.oid=c.confrelid LEFT JOIN pg_index i ON i.indexrelid=c.conindid
    WHERE c.conrelid=ANY($1::oid[]) AND c.contype IN ('p','u','f') ORDER BY c.conrelid,c.conname`,
    [relations.map(({ oid }) => oid)]);
  const preamble = [
    "// Generated from the versioned SQL migrations by npm run db:types.",
    "// SQL migrations remain authoritative for PostgreSQL constraints, indexes, policies and triggers.",
    'import { sql } from "drizzle-orm";',
    'import { pgTable, pgView, text, uuid, boolean, integer, smallint, bigint, numeric, char, jsonb, timestamp, date, customType, primaryKey, unique, foreignKey, type PgTableExtraConfigValue } from "drizzle-orm/pg-core";',
    'import type { Buffer } from "node:buffer";',
    'const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });',
    "",
  ];
  const output = [...preamble];
  for (const relation of relations) {
    const fields = columns.filter((column)=>column.oid===relation.oid);
    const keys = constraints.filter((constraint)=>constraint.oid===relation.oid);
    const name = camel(relation.name);
    const isView = relation.relkind==="v";
    output.push(`export const ${name} = ${isView ? "pgView" : "pgTable"}(${quote(relation.name)}, {`);
    for (const field of fields) output.push(`  ${camel(field.name)}: ${builder(field)},`);
    if (isView) { output.push("}).existing();",""); continue; }
    output.push("}, (table): PgTableExtraConfigValue[] => [");
    for (const key of keys) {
      const local = key.cols.map((column)=>`table.${camel(column)}`).join(", ");
      if (key.kind==="p") output.push(`  primaryKey({ name: ${quote(key.name)}, columns: [${local}] }),`);
      else if (key.kind==="u") output.push(`  unique(${quote(key.name)}).on(${local})${key.nulls_not_distinct ? ".nullsNotDistinct()" : ""},`);
      else {
        const target = key.target===relation.name ? "table" : camel(key.target);
        const foreign = key.target_cols.map((column)=>`${target}.${camel(column)}`).join(", ");
        output.push(`  foreignKey({ name: ${quote(key.name)}, columns: [${local}], foreignColumns: [${foreign}] })${key.delete_action==="c" ? '.onDelete("cascade")' : ""},`);
      }
    }
    output.push(`])${relation.rls ? ".enableRLS()" : ""};`,"");
  }
  mkdirSync("src/server/db", { recursive: true });
  writeFileSync("src/server/db/schema.ts",output.join("\n"));
  console.log(`Generated typed models for ${relations.filter(({relkind})=>relkind==="r").length} tables and ${relations.filter(({relkind})=>relkind==="v").length} views`);
} finally {
  await client.end();
}
