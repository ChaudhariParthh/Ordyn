import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {accountUpdateSchema} from "../../src/server/db/account-contract";

it("accepts only approved personal preference fields",()=>{
  const input={displayName:"  Agency user  ",theme:"system",optionalReviewReminderEmail:false,guard:"a".repeat(64),intent:randomUUID()};
  expect(accountUpdateSchema.parse(input)).toMatchObject({displayName:"Agency user",theme:"system"});
  for(const extension of [{theme:"custom"},{optionalReviewReminderEmail:"true"},{displayName:" "},{guard:"bad"},{userId:randomUUID()},{accountState:"active"},{optionalSecurityEmail:false}]){
    expect(accountUpdateSchema.safeParse({...input,...extension}).success).toBe(false);
  }
});
