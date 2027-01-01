import { createHash } from "node:crypto";
import { once } from "node:events";
import { connect } from "node:net";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { verifiedMime } from "../src/server/files/private-storage.ts";

const env = { ...parseEnv(readFileSync(".env", "utf8")), ...process.env };
const origin = env.APP_URL ?? "http://localhost:3000", secret = env.ORDYN_SCANNER_SECRET, port = Number(env.ORDYN_CLAMD_PORT ?? 53310);
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) || !secret || secret.length < 32 || !Number.isInteger(port) || port < 1 || port > 65535) throw Error("Local scanner configuration unavailable");
const authorization = "Bearer " + secret;

async function clamd(command, stream, expectedBytes, expectedMime) {
  const socket = connect(port, "127.0.0.1");
  socket.setTimeout(150000, () => socket.destroy(Error("Scanner timeout")));
  let reply = "";
  const response = new Promise((resolve, reject) => {
    socket.on("data", data => { reply += data.toString("utf8"); if (reply.length > 4096) socket.destroy(Error("Invalid scanner response")); else if (reply.includes("\0")) resolve(reply.split("\0")[0]); });
    socket.on("error", reject);
    socket.on("close", () => { if (!reply.includes("\0")) reject(Error("Incomplete scanner response")); });
  });
  // Avoid an unhandled rejection while a stream is still being written.
  response.catch(() => undefined);
  const hash = createHash("sha256"); let bytes = 0, head = Buffer.alloc(0);
  try {
    await once(socket, "connect");
    socket.write("z" + command + "\0");
    if (stream) {
      for await (const chunk of stream) {
        const data = Buffer.from(chunk); bytes += data.length;
        if (bytes > expectedBytes || bytes > 25000000) throw Error("Invalid file size");
        hash.update(data); if (head.length < 512) head = Buffer.concat([head, data.subarray(0, 512 - head.length)]);
        const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
        if (!socket.write(length)) await once(socket, "drain");
        if (!socket.write(data)) await once(socket, "drain");
      }
      socket.write(Buffer.alloc(4));
      if (bytes !== expectedBytes || !verifiedMime(head, expectedMime)) throw Error("Invalid file content");
    }
    return { reply: await response, bytes, digest: hash.digest("hex") };
  } finally { socket.destroy(); }
}
async function post(path, data) {
  const response = await fetch(origin + path, { method: "POST", headers: { authorization, "Content-Type": "application/json" }, body: JSON.stringify(data), signal: AbortSignal.timeout(150000) });
  if (response.status === 204) return null;
  if (!response.ok) throw Error("Scanner gateway unavailable");
  return response.json();
}
async function batch() {
  const version = (await clamd("VERSION")).reply;
  const parts = version.split("/");
  if (parts.length !== 3 || !parts[0].startsWith("ClamAV ")) throw Error("Scanner version unavailable");
  const definitionsAt = new Date(parts[2] + " UTC").toISOString();
  const metadata = { scannerVersion: parts[0] + "/" + parts[1], definitionsAt };
  const job = await post("/api/v1/internal/scanner/claim", { ...metadata, maxFiles: 1 });
  if (!job) return { claimed: 0 };
  if (!/^\/api\/v1\/internal\/scanner\/jobs\/[0-9a-f-]{36}\/content$/i.test(job.quarantinePath)) throw Error("Invalid quarantine path");
  const response = await fetch(origin + job.quarantinePath, { headers: { authorization, "x-scan-lease": job.leaseToken }, signal: AbortSignal.timeout(150000) });
  if (!response.ok || !response.body) throw Error("Quarantine unavailable");
  const scanned = await clamd("INSTREAM", response.body, Number(job.expectedBytes), job.claimedMime);
  if (scanned.digest !== job.expectedDigest) throw Error("Quarantine digest changed");
  const result = scanned.reply === "stream: OK" ? "clean" : /^stream: .+ FOUND$/.test(scanned.reply) ? "infected" : "error";
  await post(`/api/v1/internal/scanner/jobs/${job.leaseId}/result`, { ...metadata, leaseToken: job.leaseToken, attachmentId: job.attachmentId, bytesVerified: String(scanned.bytes), digest: scanned.digest, detectedMime: job.claimedMime, result, ...(result === "error" ? { reasonCode: "SCAN_ERROR" } : {}) });
  return { claimed: 1, result };
}
const watch = process.argv.includes("--watch");
let stopping = false;
process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });
do {
  try { console.log(JSON.stringify(await batch())); }
  catch { console.error("Scanner or gateway unavailable. Files remain private."); if (!watch) process.exitCode = 1; }
  if (watch && !stopping) await new Promise(resolve => setTimeout(resolve, 15000));
} while (watch && !stopping);
