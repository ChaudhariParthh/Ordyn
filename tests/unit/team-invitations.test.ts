import { randomUUID } from "node:crypto";
import { expect,it } from "vitest";
import { invitationCommandSchema } from "../../src/server/db/team-contract";
it("normalizes agency email and excludes owner or client invitations",()=>{
  const base={orgId:randomUUID(),intent:randomUUID(),op:"invite",email:" Guest@Example.com ",role:"manager"};
  expect(invitationCommandSchema.parse(base)).toMatchObject({email:"guest@example.com"});
  for(const role of ["owner","approver","reviewer"]) expect(invitationCommandSchema.safeParse({...base,role}).success).toBe(false);
  expect(invitationCommandSchema.safeParse({...base,token:"injected"}).success).toBe(false);
});
