import { randomUUID } from "node:crypto";
import { expect,it } from "vitest";
import { memberCommandSchema } from "../../src/server/db/team-contract";
it("requires a guarded intent, ordinary role and bounded removal reason",()=>{
  const base={orgId:randomUUID(),membershipId:randomUUID(),intent:randomUUID(),guard:"a".repeat(64)};
  expect(memberCommandSchema.safeParse({...base,op:"change_role",role:"manager"}).success).toBe(true);
  expect(memberCommandSchema.safeParse({...base,op:"change_role",role:"owner"}).success).toBe(false);
  expect(memberCommandSchema.safeParse({...base,op:"revoke",reason:"   "}).success).toBe(false);
  expect(memberCommandSchema.safeParse({...base,op:"revoke",reason:"  Contract ended  "}).data).toMatchObject({reason:"Contract ended"});
  expect(memberCommandSchema.safeParse({...base,guard:"bad",op:"change_role",role:"admin"}).success).toBe(false);
});
