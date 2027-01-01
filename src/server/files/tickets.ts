import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { fileScopeSchema, digestSchema } from "../db/files";

const ticketSchema = fileScopeSchema.extend({ expires: z.number().int(), digest: digestSchema, disposition: z.enum(["attachment", "inline"]), subject: z.string() });
function sign(value: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw Error("Missing ticket configuration");
  return createHmac("sha256", secret).update(value).digest();
}
function subject(actor: string, session: string) { return sign(JSON.stringify(["ordyn.file.subject", actor, session])).toString("base64url"); }
export function downloadTicket(scope: z.infer<typeof fileScopeSchema>, actor: string, session: string, digest: string, disposition: "attachment" | "inline") {
  const expires = Date.now() + 120000;
  const payload = Buffer.from(JSON.stringify(ticketSchema.parse({ ...scope, expires, digest, disposition, subject: subject(actor, session) }))).toString("base64url");
  return { url: `/api/v1/files/${scope.attachmentId}/content?ticket=${payload}.${sign("ordyn.file.ticket." + payload).toString("base64url")}`, expiresAt: new Date(expires).toISOString() };
}
export function verifyDownloadTicket(value: string, actor: string, session: string) {
  if (value.length > 2048 || !/^[-_a-zA-Z0-9]+\.[-_a-zA-Z0-9]+$/.test(value)) throw Error("INVALID_TICKET");
  const [payload, signature] = value.split("."), actual = Buffer.from(signature, "base64url"), expected = sign("ordyn.file.ticket." + payload);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw Error("INVALID_TICKET");
  const result = ticketSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  if (result.expires <= Date.now() || result.subject !== subject(actor, session)) throw Error("INVALID_TICKET");
  return result;
}
