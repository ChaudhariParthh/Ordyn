// Better Auth uses these model keys. The Drizzle tables map camelCase library
// fields to the specified physical snake_case columns and text IDs.
import { authUsers, authSessions, authAccounts, authVerifications, authTwoFactor } from "./schema";

export const authTableMap = {
  user: authUsers,
  session: authSessions,
  account: authAccounts,
  verification: authVerifications,
  twoFactor: authTwoFactor,
} as const;
