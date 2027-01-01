import {sql,type SQL} from "drizzle-orm";
import {accountPreferencesSchema,accountUpdateSchema,type AccountUpdate} from "./account-contract";

type Executor={execute(statement:SQL):PromiseLike<{rows:readonly Record<string,unknown>[]}>};

export async function readAccountPreferences(tx:Executor,actor:string,session:string) {
  const {rows}=await tx.execute(sql`select ordyn_private.account_preferences(${actor},${session}) as settings`);
  return accountPreferencesSchema.parse(rows[0]?.settings);
}
export async function updateAccountPreferences(tx:Executor,actor:string,session:string,input:AccountUpdate) {
  const value=accountUpdateSchema.parse(input);
  const {rows}=await tx.execute(sql`select ordyn_private.account_preferences_update(
    ${actor},${session},${value.displayName},${value.theme},${value.optionalReviewReminderEmail},${value.guard},${value.intent}::uuid
  ) as settings`);
  return accountPreferencesSchema.parse(rows[0]?.settings);
}
