import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { link, mkdir, open, readFile, stat, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const maxBytes = 25000000;
export function fileLimit() {
  const n = Number(process.env.ORDYN_FILE_MAX_BYTES ?? maxBytes);
  if (!Number.isSafeInteger(n) || n < 1 || n > maxBytes) throw Error("Invalid file limit");
  return n;
}
export function privatePath(key: string) {
  if (!/^(quarantine|clean)\/[0-9a-f-]{36}\/(org|[0-9a-f-]{36})\/[0-9a-f-]{36}$/i.test(key)) throw Error("INVALID_OBJECT_KEY");
  return resolve(process.cwd(), ".ordyn-private", process.env.ORDYN_AUTH_TEST === "1" ? "test" : "local", ...key.split("/"));
}
export async function withObjectLock<T>(key: string, work: () => Promise<T>, cleanup = false) {
  const lock = privatePath(key.replace(/^clean\//, "quarantine/")) + ".lock";
  await mkdir(dirname(lock), { recursive: true });
  let handle;
  try { handle = await open(lock, "wx"); }
  catch (error) {
    if (!cleanup || (error as NodeJS.ErrnoException).code !== "EEXIST" || Date.now() - (await stat(lock)).mtimeMs < 16 * 60000) throw error;
    // Uploads have a strict 15-minute deadline; an abandoned lock must age beyond it before cleanup.
    await unlink(lock);
    handle = await open(lock, "wx");
  }
  const owner=randomUUID();
  await handle.writeFile(owner);
  try { return await work(); }
  finally {
    await handle.close();
    const current=await readFile(lock,"utf8").catch(error=>{if(error.code!=="ENOENT")throw error;return null;});
    if(current===owner) await unlink(lock).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
}
export function verifiedMime(head: Buffer, mime: string) {
  const ascii = head.toString("ascii"), hex = head.toString("hex");
  switch (mime) {
    case "image/png": return hex.startsWith("89504e470d0a1a0a");
    case "image/jpeg": return hex.startsWith("ffd8ff");
    case "image/webp": return ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP";
    case "image/gif": return ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a");
    case "application/pdf": return ascii.startsWith("%PDF-");
    case "application/zip": return hex.startsWith("504b0304") || hex.startsWith("504b0506");
    case "video/mp4": return ascii.slice(4, 8) === "ftyp";
    case "video/webm": return hex.startsWith("1a45dfa3");
    case "text/plain": case "text/csv": return !head.includes(0);
    default: return false;
  }
}
function textDecoder(mime: string) {
  return mime === "text/plain" || mime === "text/csv" ? new TextDecoder("utf-8", { fatal: true }) : undefined;
}
function validateText(decoder: TextDecoder | undefined, chunk: Buffer) {
  if (decoder) for (const character of decoder.decode(chunk, { stream: true })) {
    const code=character.charCodeAt(0);
    if(code<32&&code!==9&&code!==10&&code!==13)throw Error("INVALID_CONTENT");
  }
}
export async function inspectObject(key: string, expectedBytes: number, mime: string) {
  const hash = createHash("sha256"), decoder = textDecoder(mime);
  let bytes = 0, head = Buffer.alloc(0);
  for await (const chunk of createReadStream(privatePath(key), { highWaterMark: 65536 })) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buf.length;
    if (bytes > expectedBytes || bytes > maxBytes) throw Error("INVALID_CONTENT");
    hash.update(buf);
    if (head.length < 512) head = Buffer.concat([head, buf.subarray(0, 512 - head.length)]);
    validateText(decoder, buf);
  }
  decoder?.decode();
  if (bytes !== expectedBytes || !verifiedMime(head, mime)) throw Error("INVALID_CONTENT");
  return { bytes, digest: hash.digest("hex"), mime };
}
export async function writeQuarantine(key: string, body: ReadableStream<Uint8Array>, expectedBytes: number, mime: string, expectedDigest: string | null, deadline = Date.now() + 15 * 60000) {
  if (expectedBytes < 1 || expectedBytes > fileLimit()) throw Error("CONTENT_TOO_LARGE");
  const path = privatePath(key), partial = path + ".partial";
  await mkdir(dirname(path), { recursive: true });
  try {
    await stat(path);
    const existing = await inspectObject(key, expectedBytes, mime);
    if (expectedDigest && existing.digest !== expectedDigest) throw Error("INVALID_CONTENT");
    const reader = body.getReader(), hash = createHash("sha256");
    let bytes = 0;
    try {
      for (;;) {
        const item = await reader.read();
        if (item.done) break;
        bytes += item.value.length;
        if (bytes > expectedBytes) throw Error("CONTENT_TOO_LARGE");
        hash.update(item.value);
      }
      if (bytes !== expectedBytes || hash.digest("hex") !== existing.digest) throw Error("INVALID_CONTENT");
    } finally { await reader.cancel().catch(() => undefined); }
    return existing;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const handle = await open(partial, "wx"), reader = body.getReader(), hash = createHash("sha256"), decoder = textDecoder(mime);
  let bytes = 0, head = Buffer.alloc(0), closed = false;
  const timer = setTimeout(() => { void reader.cancel().catch(() => undefined); }, Math.max(0, deadline - Date.now()));
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      const data = Buffer.from(item.value);
      if (Date.now() >= deadline) throw Error("UPLOAD_EXPIRED");
      bytes += data.length;
      if (bytes > expectedBytes || bytes > fileLimit()) throw Error("CONTENT_TOO_LARGE");
      hash.update(data);
      if (head.length < 512) head = Buffer.concat([head, data.subarray(0, 512 - head.length)]);
      validateText(decoder, data);
      await handle.writeFile(data);
    }
    decoder?.decode();
    const digest = hash.digest("hex");
    if (bytes !== expectedBytes || !verifiedMime(head, mime) || (expectedDigest && digest !== expectedDigest)) throw Error("INVALID_CONTENT");
    await handle.sync();
    await handle.close();
    closed = true;
    if (Date.now() >= deadline) throw Error("UPLOAD_EXPIRED");
    try { await link(partial, path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if ((await inspectObject(key, bytes, mime)).digest !== digest) throw Error("INVALID_CONTENT",{cause:error});
    }
    return { bytes, digest, mime };
  } finally {
    clearTimeout(timer);
    if (!closed) await handle.close().catch(() => undefined);
    await reader.cancel().catch(() => undefined);
    await unlink(partial).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
}
export async function promoteClean(quarantine: string, finalKey: string, bytes: number, mime: string, digest: string) {
  const final = privatePath(finalKey), source = privatePath(quarantine);
  await mkdir(dirname(final), { recursive: true });
  try {
    const result = await inspectObject(finalKey, bytes, mime);
    if (result.digest !== digest) throw Error("INVALID_CONTENT");
    try { const staged=await inspectObject(quarantine,bytes,mime);if(staged.digest!==digest)throw Error("INVALID_CONTENT");await unlink(source); }
    catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const result = await inspectObject(quarantine, bytes, mime);
  if (result.digest !== digest) throw Error("INVALID_CONTENT");
  try { await link(source, final); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    if ((await inspectObject(finalKey, bytes, mime)).digest !== digest) throw Error("INVALID_CONTENT",{cause:error});
  }
  await unlink(source).catch(error => { if (error.code !== "ENOENT") throw error; });
}
export async function removePrivateObject(key: string) {
  const path = privatePath(key);
  for (const target of [path, path + ".partial"]) {
    try { await unlink(target); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}
export async function fileStream(key: string) {
  const path = privatePath(key), info = await stat(path);
  if (!info.isFile()) throw Error("FILE_UNAVAILABLE");
  return { stream: createReadStream(path), bytes: info.size };
}
