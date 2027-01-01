import "server-only";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createHmac } from "node:crypto";
import { Pool } from "pg";
import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/node-postgres";
import { createTransport } from "nodemailer";
import { authTableMap } from "./db/auth-schema";

export const origin = process.env.APP_URL ?? "http://localhost:3000";
export const googleReady = Boolean(
  process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET,
);
const secret = process.env.BETTER_AUTH_SECRET;
const test = process.env.ORDYN_AUTH_TEST === "1";
export function roleUrl(role: "auth" | "business" | "client") {
  const env = test ? "TEST" : "DEV";
  const key = "ORDYN_" + env + "_" + role.toUpperCase() + "_RUNTIME_URL";
  const raw =
    process.env[key] ??
    parseEnv(readFileSync(".env.database.local", "utf8"))[key];
  if (!raw) throw Error("Missing local role");
  const url = new URL(raw);
  if (
    !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) ||
    url.protocol !== "postgresql:" ||
    url.host !== "127.0.0.1:55432" ||
    url.pathname !== (test ? "/ordyn_test" : "/ordyn_local") ||
    url.username !== "ordyn_" + env.toLowerCase() + "_" + role + "_runtime"
  )
    throw Error("Local authentication configuration unavailable");
  return raw;
}
let pool: Pool | undefined;
export function db() {
  return (pool ??= new Pool({
    connectionString: roleUrl("auth"),
    max: 5,
    connectionTimeoutMillis: 5000,
  }));
}
export async function limit(
  key: string,
  seconds: number,
  max: number,
  mode = "hit",
) {
  if (!secret || secret.length < 32)
    throw Error("Missing authentication configuration");
  const digest = createHmac("sha256", secret).update(key).digest();
  const result = await db().query(
    "select ordyn_private.throttle($1,$2,$3,$4) as ok",
    [digest, seconds, max, mode],
  );
  return result.rows[0].ok === true;
}
async function mail(to: string, token: string, reset = false) {
  const subject = reset
    ? "Reset your Ordyn password"
    : "Verify your Ordyn email";
  const link =
    origin +
    (reset ? "/reset-password" : "/verify-email") +
    "#token=" +
    encodeURIComponent(token);
  await sendLocalMail(to, subject, subject + "\n\n" + link + "\n\nIgnore this message if you did not make this request.");
}

export async function sendLocalMail(to: string, subject: string, text: string) {
  if (!(await limit("mail", 86400, 100))) throw Error("Delivery unavailable");
  const port = Number(process.env.LOCAL_SMTP_PORT ?? "51025");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid local mail port");
  await createTransport({
    host: "127.0.0.1",
    port,
    ignoreTLS: true,
    connectionTimeout: 5000,
  }).sendMail({
    from: "Ordyn <accounts@ordyn.test>",
    to,
    subject,
    text,
  });
}
export async function record(actor: string, event: string, consent = false) {
  await db().query(
    "insert into ordyn_private.identity_events(actor,event,terms_version,privacy_version) values($1,$2,$3,$3)",
    [actor, event, consent ? "local-v1" : null],
  );
}
function createAuth() {
  if (!secret || secret.length < 32)
    throw Error("Missing authentication configuration");
  return betterAuth({
    appName: "Ordyn",
    secret,
    baseURL: origin,
    trustedOrigins: [origin],
    logger: { disabled: true },
    database: drizzleAdapter(drizzle(db()), {
      provider: "pg",
      schema: authTableMap,
      transaction: true,
    }),
    advanced: {
      ipAddress: { disableIpTracking: true },
      defaultCookieAttributes: { sameSite: "lax", httpOnly: true },
    },
    session: {
      expiresIn: 86400,
      updateAge: 3600,
      freshAge: 600,
      cookieCache: { enabled: false },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: true,
      autoSignIn: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 900,
      sendResetPassword: async ({ user, token }) =>
        mail(user.email, token, true),
    },
    emailVerification: {
      sendOnSignUp: true,
      expiresIn: 3600,
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, token }) => mail(user.email, token),
    },
    socialProviders: googleReady
      ? {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID!,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
            prompt: "select_account",
            mapProfileToUser(profile) {
              if (profile.email_verified !== true)
                throw Error("Verified Google identity required");
              return { emailVerified: true };
            },
          },
        }
      : {},
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
        allowDifferentEmails: false,
        trustedProviders: [],
      },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user, context) =>
            record(user.id, "registered", context?.path === "/sign-up/email"),
        },
      },
    },
    plugins: [
      twoFactor({
        issuer: "Ordyn",
        allowPasswordless: true,
        backupCodeOptions: { storeBackupCodes: "encrypted" },
      }),
    ],
  });
}
let auth: ReturnType<typeof createAuth> | undefined;
export function authService() {
  return (auth ??= createAuth());
}

export async function identity(headers: Headers) {
  const session = await authService().api.getSession({
    headers,
    query: { disableRefresh: true },
  });
  if (!session?.user.emailVerified) return null;
  const { user, session: s } = session;
  const result = await db().query(
    `select u.two_factor_enabled as enrolled,
 a.mfa_verified_at is not null as challenged,
 s.created_at>now()-interval '10 minutes' as recent,
 ordyn_private.identity_ok(u.id,s.id,false) as allowed,
 exists(select from auth_accounts where user_id=u.id and provider_id='credential') as password,
 exists(select from auth_accounts where user_id=u.id and provider_id='google') as google,
 ordyn_private.has_identity_consent(u.id,s.id) as consent
 from auth_sessions s join auth_users u on u.id=s.user_id
 left join session_assurance a on a.session_id=s.id
 where s.id=$1 and s.user_id=$2 and s.expires_at>now() and a.revoked_at is null`,
    [s.id, user.id],
  );
  const row = result.rows[0];
  if (!row || (!row.allowed && (!row.enrolled || row.challenged))) return null;
  return {
    actorId: user.id,
    sessionId: s.id,
    name: user.name,
    email: user.email,
    enrolled: Boolean(row.enrolled),
    challenged: Boolean(row.challenged),
    recent: Boolean(row.recent),
    password: Boolean(row.password),
    google: Boolean(row.google),
    consent: Boolean(row.consent),
  };
}
export type Identity = NonNullable<Awaited<ReturnType<typeof identity>>>;
export async function workspaces(user: Identity) {
  return (
    await db().query<{
      org: string;
      label: string;
      portal: "agency" | "client";
      member_role: string;
    }>("select * from ordyn_private.workspaces($1,$2) order by label", [
      user.actorId,
      user.sessionId,
    ])
  ).rows;
}
