import {createHmac,timingSafeEqual} from "node:crypto";
import {z} from "zod";

const positionSchema=z.tuple([z.string().max(512),z.uuid()]);
type Position=z.infer<typeof positionSchema>;
function signature(scope:unknown,payload:string) {
  const secret=process.env.BETTER_AUTH_SECRET;
  if(!secret||secret.length<32)throw Error("Missing cursor configuration");
  return createHmac("sha256",secret).update(JSON.stringify(["ordyn.cursor.v1",scope,payload])).digest();
}
export function signCursor(scope:unknown,position:Position) {
  const payload=Buffer.from(JSON.stringify(positionSchema.parse(position))).toString("base64url");
  return payload+"."+signature(scope,payload).toString("base64url");
}
export function readCursor(scope:unknown,value:string|undefined):Position|null {
  if(!value)return null;
  if(value.length>2048||!/^[-_a-zA-Z0-9]+\.[-_a-zA-Z0-9]+$/.test(value))throw Error("INVALID_CURSOR");
  const [payload,mac]=value.split(".");
  const expected=signature(scope,payload),actual=Buffer.from(mac,"base64url");
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw Error("INVALID_CURSOR");
  return positionSchema.parse(JSON.parse(Buffer.from(payload,"base64url").toString("utf8")));
}
