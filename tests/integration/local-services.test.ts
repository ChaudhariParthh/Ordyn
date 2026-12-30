import { randomUUID } from "node:crypto";
import { Client } from "pg";
import nodemailer from "nodemailer";
import { expect, it } from "vitest";

it("connects to local PostgreSQL 18 and rolls back a transaction", async () => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Configure the local database in .env");
  const url = new URL(connectionString);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" ||
      url.port !== "55432" || url.pathname !== "/ordyn_local" ||
      url.username !== "ordyn_local" || url.search !== "") {
    throw new Error("Integration checks require the dedicated local database");
  }
  const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const version = await client.query("SHOW server_version_num");
    expect(Number(version.rows[0].server_version_num)).toBeGreaterThanOrEqual(180000);
    expect(Number(version.rows[0].server_version_num)).toBeLessThan(190000);
    const timezone = await client.query("SHOW TimeZone");
    expect(timezone.rows[0].TimeZone).toBe("UTC");
    await client.query("BEGIN");
    await client.query("CREATE TEMP TABLE ordyn_smoke (value integer)");
    await client.query("INSERT INTO ordyn_smoke VALUES (1)");
    await client.query("ROLLBACK");
    const result = await client.query("SELECT to_regclass('pg_temp.ordyn_smoke') AS relation");
    expect(result.rows[0].relation).toBeNull();
  } finally {
    await client.end();
  }
});

it("captures a synthetic email in the loopback Mailpit inbox", async () => {
  const transport = nodemailer.createTransport({
    host: "127.0.0.1", port: 51025, secure: false,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 5000,
  });
  const subject = `Ordyn local smoke ${randomUUID()}`;
  try {
    await transport.sendMail({
      from: "ordyn@example.invalid", to: "test@example.invalid",
      subject, text: "Synthetic local test email.",
    });
    const response = await fetch("http://127.0.0.1:58025/api/v1/messages");
    expect(response.ok).toBe(true);
    const inbox = await response.json() as { messages: { Subject: string }[] };
    expect(inbox.messages.some((message) => message.Subject === subject)).toBe(true);
  } finally {
    transport.close();
  }
});
