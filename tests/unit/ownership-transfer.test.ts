import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {transferCommandSchema} from "../../src/server/db/ownership-contract";
it("accepts only typed organization-scoped transfer intents",()=>{
  const base={orgId:randomUUID(),intent:randomUUID()};
  expect(transferCommandSchema.safeParse({...base,op:"initiate",toMembershipId:randomUUID()}).success).toBe(true);
  expect(transferCommandSchema.safeParse({...base,op:"accept",transferId:randomUUID()}).success).toBe(true);
  expect(transferCommandSchema.safeParse({...base,op:"accept",transferId:randomUUID(),role:"owner"}).success).toBe(false);
  expect(transferCommandSchema.safeParse({...base,op:"cancel",transferId:"invalid"}).success).toBe(false);
});
