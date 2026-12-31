import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authService,
  db,
  googleReady,
  identity,
  limit,
  origin,
  record,
} from "@/server/auth";

const common = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};
function reply(data: object, status = 200, source?: Response, errorCode?: string, details?: object) {
  const requestId = crypto.randomUUID();
  const codes: Record<number, string> = {
    400: "INVALID_INPUT",
    401: "UNAUTHENTICATED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    409: "CONFLICT",
    413: "PAYLOAD_TOO_LARGE",
    429: "RATE_LIMITED",
    503: "PROVIDER_UNAVAILABLE",
  };
  const result =
    status < 400
      ? { ok: true, requestId, data }
      : {
          ok: false,
          requestId,
          error: {
            code: errorCode ?? codes[status],
            message: "error" in data ? data.error : "Request failed",
            retryable: status === 429 || status === 503,
            ...(details ? { details } : {}),
          },
        };
  const r = NextResponse.json(result, { status, headers: common });
  for (const cookie of source?.headers.getSetCookie() ?? [])
    r.headers.append("set-cookie", cookie);
  return r;
}
const fail = (status = 400) =>
  reply(
    {
      error:
        status === 429
          ? "Please wait before trying again."
          : status === 503
            ? "Service unavailable. Try again later."
            : "Unable to complete this request. Check your details or sign in again.",
    },
    status,
  );
const email = z.email().max(254).toLowerCase(),
  password = z.string().min(12).max(128),
  token = z.string().min(16).max(4096);
const paths: Record<string, string> = {
  signup: "sign-up/email",
  login: "sign-in/email",
  google: "sign-in/social",
  link: "link-social",
  verify: "verify-email",
  resend: "send-verification-email",
  forgot: "request-password-reset",
  reset: "reset-password",
  logout: "sign-out",
  enroll: "two-factor/enable",
  totp: "two-factor/verify-totp",
  backup: "two-factor/verify-backup-code",
  codes: "two-factor/generate-backup-codes",
  revoke: "revoke-session",
  others: "revoke-other-sessions",
  all: "revoke-sessions",
  password: "change-password",
};
const commands = ["onboard", "accept", "dismiss", "consent"];
const consent = z.literal(true);
type Context = { params: Promise<{ all: string[] }> };

export async function GET(req: NextRequest, { params }: Context) {
  if (req.headers.get("host") !== new URL(origin).host) return fail(403);
  if ((await params).all.join("/") !== "callback/google" || !googleReady)
    return fail(404);
  try {
    if (!(await limit("local:oauth", 60, 10))) return fail(429);
    const result = await authService().handler(
      new Request(origin + "/api/auth/callback/google" + req.nextUrl.search, {
        headers: { cookie: req.headers.get("cookie") ?? "" },
      }),
    );
    const destination = new URL(
      result.headers.get("location") ?? "/login",
      origin,
    );
    const next =
      destination.origin === origin &&
      ["/select-workspace", "/account"].includes(destination.pathname) &&
      !destination.search
        ? destination.pathname
        : "/login?error=oauth";
    const response = NextResponse.redirect(new URL(next, origin), {
      headers: common,
    });
    for (const c of result.headers.getSetCookie())
      response.headers.append("set-cookie", c);
    return response;
  } catch {
    return fail(503);
  }
}

export async function POST(req: NextRequest, { params }: Context) {
  const { all } = await params;
  const action = all[0];
  if (
    all.length !== 1 ||
    (!Object.hasOwn(paths, action) && !commands.includes(action))
  )
    return fail(404);
  if (
    req.headers.get("origin") !== origin ||
    req.headers.get("host") !== new URL(origin).host ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return fail(403);
  if (
    !req.headers.get("content-length") ||
    Number(req.headers.get("content-length")) > 16384
  )
    return fail(413);
  try {
    const b = z.record(z.string(), z.unknown()).parse(await req.json());
    const headers = new Headers({
      cookie: req.headers.get("cookie") ?? "",
      origin,
      "content-type": "application/json",
    });
    if (action !== "logout" && !(await limit("http:local", 60, 60)))
      return fail(429);
    const user = await identity(headers);
    const challenge = action === "totp" || action === "backup";
    if (
      user &&
      !user.consent &&
      !challenge &&
      !["consent", "logout"].includes(action)
    )
      return fail(403);
    const sensitive = [
      "link",
      "codes",
      "revoke",
      "others",
      "all",
      "password",
      "enroll",
      "onboard",
    ].includes(action);
    if (sensitive || action === "accept") {
      if (!user) return fail(401);
      if (
        (user.enrolled && !user.challenged) ||
        (action === "onboard" && !user.challenged)
      )
        return reply({ next: "/mfa" });
      if (sensitive && !user.recent)
        return reply(
          { error: "Sign out and sign in again to confirm your identity." },
          403,
        );
      if (!(await limit("secure:" + user.actorId, 60, 10))) return fail(429);
    }
    if (
      (action === "login" || action === "google" || action === "signup") &&
      user
    )
      return fail(409);
    const address = ["signup", "login", "forgot", "resend"].includes(action)
      ? email.parse(b.email)
      : user?.email;
    const pending =
      challenge && !user
        ? decodeURIComponent(
            req.cookies.get("better-auth.two_factor")?.value ?? "",
          ).split(".")[0]
        : "";
    const subject =
      address ??
      (pending
        ? (
            await db().query(
              "select email from auth_users join auth_verifications on value=auth_users.id where identifier=$1 and expires_at>now()",
              [pending],
            )
          ).rows[0]?.email
        : null) ??
      "anonymous";
    // All loopback traffic shares one IP bucket. Never trust forwarded IP headers.
    const keys = ["local", "identity:" + subject];
    if (action === "signup" && !(await limit("signup:local", 60, 5)))
      return fail(429);
    const proof =
      challenge ||
      ["login", "reset", "enroll", "codes", "password"].includes(action);
    for (const key of keys) {
      if (
        proof &&
        (!(await limit("burst:" + key, 10, 3)) ||
          !(await limit("fail:" + key, 300, 5, "check")))
      )
        return fail(429);
      if (
        ["forgot", "resend"].includes(action) &&
        !(await limit("mail:" + key, 900, 3))
      )
        return fail(429);
      if (
        key !== "local" &&
        action !== "logout" &&
        !(await limit("http:" + key, 60, 60))
      )
        return fail(429);
    }
    let body: Record<string, unknown> = {};
    switch (action) {
      case "consent": {
        if (!user || (user.enrolled && !user.challenged)) return fail(403);
        consent.parse(b.accepted);
        if (!(await limit("secure:" + user.actorId, 60, 10))) return fail(429);
        if (!user.consent) await record(user.actorId, "terms.accepted", true);
        return reply({ next: "/select-workspace" });
      }
      case "dismiss": {
        const response = reply({ next: "/select-workspace" });
        response.cookies.delete("ordyn-invite");
        return response;
      }
      case "onboard": {
        const data = z
          .object({
            name: z.string().trim().min(2).max(120),
            slug: z
              .string()
              .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
              .max(63),
            timezone: z
              .string()
              .max(80)
              .refine(
                (v) =>
                  v === "UTC" || Intl.supportedValuesOf("timeZone").includes(v),
              ),
            currency: z.enum(["INR", "USD"]),
            intent: z.uuid(),
          })
          .parse(b);
        const { rows } = await db().query(
          "select ordyn_private.onboard($1,$2,$3,$4,$5,$6,$7) as org",
          [
            user!.actorId,
            user!.sessionId,
            data.name,
            data.slug,
            data.timezone,
            data.currency,
            data.intent,
          ],
        );
        return reply({ next: "/agency/dashboard?org=" + rows[0].org });
      }
      case "accept": {
        consent.parse(b.accepted);
        const digest = createHash("sha256")
          .update(token.parse(req.cookies.get("ordyn-invite")?.value))
          .digest();
        const { rows } = await db().query(
          "select * from ordyn_private.redeem($1,$2,$3)",
          [user!.actorId, user!.sessionId, digest],
        );
        if (!rows.length) return fail(403);
        const accepted = reply({
          next: "/" + rows[0].portal + "/dashboard?org=" + rows[0].org,
        });
        accepted.cookies.delete("ordyn-invite");
        return accepted;
      }
      case "signup":
        consent.parse(b.accepted);
        body = {
          name: z.string().trim().min(2).max(120).parse(b.name),
          email: address,
          password: password.parse(b.password),
        };
        break;
      case "login":
        body = {
          email: address,
          password: z.string().min(1).max(128).parse(b.password),
          rememberMe: false,
        };
        break;
      case "forgot":
      case "resend":
        body = { email: address };
        break;
      case "reset":
        body = {
          token: token.parse(b.token),
          newPassword: password.parse(b.password),
        };
        break;
      case "google":
      case "link":
        if (!googleReady) return fail(503);
        body = {
          provider: "google",
          callbackURL:
            origin + (action === "link" ? "/account" : "/select-workspace"),
          errorCallbackURL: origin + "/login",
          disableRedirect: true,
        };
        break;
      case "enroll":
      case "codes":
        if (
          (action === "enroll" && user!.enrolled) ||
          (action === "codes" && !user!.challenged)
        )
          return fail(403);
        body = user!.password ? { password: password.parse(b.password) } : {};
        break;
      case "totp":
      case "backup":
        body = {
          code: z.string().trim().min(6).max(64).parse(b.code),
          trustDevice: false,
        };
        break;
      case "password":
        body = {
          currentPassword: password.parse(b.password),
          newPassword: password.parse(b.newPassword),
          revokeOtherSessions: true,
        };
        break;
      case "revoke": {
        const session = await db().query(
          "select token from auth_sessions where id=$1 and user_id=$2",
          [z.string().max(256).parse(b.sessionId), user!.actorId],
        );
        if (!session.rows.length) return fail(404);
        body = { token: session.rows[0].token };
        break;
      }
    }
    const verification = action === "verify";
    const url =
      origin +
      "/api/auth/" +
      paths[action] +
      (verification
        ? "?token=" + encodeURIComponent(token.parse(b.token))
        : "");
    const response = await authService().handler(
      new Request(url, {
        method: verification ? "GET" : "POST",
        headers,
        body: verification ? undefined : JSON.stringify(body),
      }),
    );
    if (["signup", "resend", "forgot"].includes(action)) {
      if (response.status >= 500) return fail(503);
      return reply({
        message: "If eligible, you’ll receive an email with the next steps.",
      });
    }
    if (!response.ok) {
      if (proof)
        for (const k of keys) await limit("fail:" + k, 300, 5, "failure");
      return fail(response.status === 429 ? 429 : 400);
    }
    const data = await response.json().catch(() => ({}));
    if (
      verification &&
      (!data.status || !(await limit("verified:" + b.token, 3600, 1)))
    )
      return fail();
    if (action === "google" || action === "link") {
      if (
        !data.url ||
        new URL(data.url).origin !== "https://accounts.google.com"
      )
        return fail();
      return reply({ next: data.url }, 200, response);
    }
    if (challenge) {
      // Enrollment rotates the session. Check the final signed cookie instead of trusting a submitted id.
      const cookies = new Map(
        (headers.get("cookie") ?? "")
          .split(/; */)
          .map((v) => [v.split("=")[0], v]),
      );
      for (const cookie of response.headers.getSetCookie()) {
        const value = cookie.split(";")[0];
        cookies.set(value.split("=")[0], value);
      }
      headers.set("cookie", [...cookies.values()].join("; "));
      const current = await authService().api.getSession({
        headers,
        query: { disableRefresh: true },
      });
      if (!current?.user.emailVerified || !current.user.twoFactorEnabled)
        return fail(403);
      const result = await db().query(
        `insert into session_assurance(session_id,user_id,authenticated_at,mfa_verified_at)
 select id,user_id,created_at,now() from auth_sessions where id=$1 and user_id=$2 and expires_at>now()
 on conflict(session_id) do update set mfa_verified_at=now() where session_assurance.revoked_at is null`,
        [current.session.id, current.user.id],
      );
      if (!result.rowCount) return fail(403);
      await record(current.user.id, "mfa." + action);
    }
    if (action === "enroll" || action === "codes")
      return reply(
        { totpURI: data.totpURI, backupCodes: data.backupCodes },
        200,
        response,
      );
    if (action === "password")
      await db().query("delete from auth_sessions where user_id=$1", [
        user!.actorId,
      ]);
    if (user && sensitive) await record(user.actorId, "security." + action);
    return reply(
      {
        next: data.twoFactorRedirect
          ? "/mfa"
          : action === "login" || challenge
            ? "/select-workspace"
            : ["others", "revoke"].includes(action)
              ? "/account"
              : "/login",
      },
      200,
      response,
    );
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return fail();
    if (error && typeof error === "object" && "code" in error && error.code === "P0001" && "message" in error) {
      if (error.message === "QUOTA_EXCEEDED") {
        // Surface only validated quota fields after the database command has
        // checked the invitation identity and organization.
        const quota = z.object({
          metric: z.enum(["agency_seats", "active_projects", "storage_bytes", "ai_successes"]),
          limit: z.string().regex(/^\d+$/),
          committed: z.string().regex(/^\d+$/),
          reserved: z.string().regex(/^\d+$/),
          periodStart: z.iso.datetime({ offset: true }).nullable(),
          periodEnd: z.iso.datetime({ offset: true }).nullable(),
        });
        let details;
        if ("detail" in error && typeof error.detail === "string") {
          try {
            const parsed = quota.safeParse(JSON.parse(error.detail));
            if (parsed.success) details = parsed.data;
          } catch {
            // A malformed detail must never expose raw database information.
          }
        }
        return reply({ error: "The organization has reached its plan limit." }, 409, undefined, "QUOTA_EXCEEDED", details);
      }
      if (error.message === "SUBSCRIPTION_RESTRICTED")
        return reply({ error: "The organization cannot add agency members under its current subscription." }, 403, undefined, "RESTRICTED");
      if (error.message === "QUOTA_UNAVAILABLE")
        return reply({ error: "The organization’s plan capacity is unavailable." }, 503, undefined, "CAPACITY_UNAVAILABLE");
    }
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      ["23505", "P0001", "P0002"].includes(String(error.code))
    )
      return fail(409);
    return fail(503);
  }
}
