import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { organizationUpdateSchema } from "../../src/server/db/organization-contract";

it("normalizes organization identity and rejects unsupported settings", () => {
  const input = { orgId: randomUUID(), name:" Agency ",slug:"Test-Agency",timezone:"UTC",defaultCurrency:"USD",guard:"a".repeat(64),intent:randomUUID() };
  expect(organizationUpdateSchema.parse(input)).toMatchObject({name:"Agency",slug:"test-agency"});
  for(const changed of [{timezone:"Not/AZone"},{slug:"../unsafe"},{defaultCurrency:"EUR"},{guard:"bad"},{owner:"other"},{logoAttachmentId:randomUUID()}]) {
    expect(organizationUpdateSchema.safeParse({...input,...changed}).success).toBe(false);
  }
});
