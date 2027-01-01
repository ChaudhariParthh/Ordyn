import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Page } from "@playwright/test";
import { randomUUID, createHash, randomBytes, createHmac } from "node:crypto";
import { parseEnv,promisify } from "node:util";
import {execFile} from "node:child_process";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { createTenantFixture } from "../fixtures/database";

function totp(key: string) {
  const bits = Array.from(key.toUpperCase(), (c) =>
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"),
  ).join("");
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map((v) => parseInt(v, 2)));
  const time = Buffer.alloc(8);
  time.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac("sha1", bytes).update(time).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1000000).padStart(
    6,
    "0",
  );
}
async function message(email: string, kind: string) {
  const url = "http://127.0.0.1:58025/api/v1/";
  for (let i = 0; i < 15; i++) {
    const messages = await (await fetch(url + "messages")).json();
    const match = messages.messages.find(
      (m: { To: { Address: string }[]; Subject: string }) =>
        m.To[0].Address === email && m.Subject.startsWith(kind),
    );
    if (match) {
      const msg = await (await fetch(url + "message/" + match.ID)).json();
      return decodeURIComponent(msg.Text.split("#token=")[1].split(/\s/)[0]);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw Error("Mailpit delivery missing");
}

test("real verification, sessions, MFA, onboarding, recovery and client isolation", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(240000);
  const email = randomUUID() + "@example.test",
    password = randomBytes(24).toString("hex");
  const connectionString = parseEnv(
    readFileSync(".env.database.local", "utf8"),
  ).ORDYN_TEST_MIGRATION_OWNER_URL!;
  if (
    new URL(connectionString).host !== "127.0.0.1:55432" ||
    new URL(connectionString).pathname !== "/ordyn_test"
  )
    throw Error("Test DB required");
  const sql = new Client({ connectionString });
  await sql.connect();
  try {
    await sql.query("set role migration_owner");
    async function post(action: string, data: object = {}, expected = 200) {
      const r = await page.request.post("/api/auth/" + action, {
        data,
        headers: { origin: baseURL! },
      });
      expect(r.status(), action).toBe(expected);
      return (await r.json()).data;
    }
    await page.goto("/agency/dashboard");
    await expect(page).toHaveURL(/login$/);
    const googleConfigured = Boolean(await page.getByText("Continue with Google").count());
    const localEnv = parseEnv(readFileSync(".env", "utf8"));
    if (localEnv.GOOGLE_CLIENT_ID && localEnv.GOOGLE_CLIENT_SECRET) {
      expect(googleConfigured).toBe(true);
    }
    await post("link", {}, 401);
    if (googleConfigured) {
      const { next } = await post("google", {});
      expect(new URL(next).origin).toBe("https://accounts.google.com");
      expect(new URL(next).searchParams.get("redirect_uri")).toBe(
        baseURL + "/api/auth/callback/google",
      );
    }
    await post("get-session", {}, 404);
    expect(
      (
        await page.request.post("/api/auth/login", {
          headers: { origin: "https://example.test" },
          data: {},
        })
      ).status(),
    ).toBe(403);
    await page.goto("/pricing");
    await page.getByLabel("Billing region").selectOption("IN");
    await page.locator("#pricing article").first().getByRole("link", { name: "Start free trial" }).click();
    await expect(page).toHaveURL(/signup\?plan=Starter&region=IN$/);
    await expect(page.getByText(/Plan of interest.*Starter/)).toBeVisible();
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
    await expect(page.locator(".theme-toggle")).toHaveCount(0);
    await page.locator("input[name=password]").fill("Password123456");
    await expect(page.getByText("Weak password")).toBeVisible();
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(page.locator("input[name=password]")).toHaveAttribute(
      "type",
      "text",
    );
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(page.locator("input[name=password]")).toHaveAttribute(
      "type",
      "password",
    );
    await page.getByLabel("Full name").fill("Local Owner");
    await page.getByLabel("Email").fill(email);
    await page.locator("input[name=password]").fill(password);
    await expect(page.getByText("Strong password")).toBeVisible();
    await page.getByRole("checkbox").first().check();
    await page.getByRole("button", { name: "Create your account" }).click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.locator("main [role=alert]")).toContainText(
      "If eligible",
    );
    // An authenticated identity with no consent evidence must complete onboarding.
    const unconsentedId = randomUUID();
    const unconsentedEmail = unconsentedId + "@example.test";
    await sql.query(
      "insert into auth_users(id,name,email,email_verified) values($1,'Consent Test',$2,true)",
      [unconsentedId, unconsentedEmail],
    );
    await sql.query(
      "insert into auth_accounts(id,user_id,provider_id,account_id,password) select $1,$1,'credential',$1,a.password from auth_accounts a join auth_users u on u.id=a.user_id where u.email=$2 and a.provider_id='credential'",
      [unconsentedId, email],
    );
    await post("login", { email: unconsentedEmail, password });
    await page.goto("/agency/dashboard");
    await expect(page).toHaveURL(/terms-acceptance$/);
    await post("onboard", {}, 403);
    await post("consent", { accepted: false }, 400);
    await page.getByRole("checkbox").check();
    await page
      .getByRole("button", { name: "Accept terms and privacy notice" })
      .click();
    await expect(page).toHaveURL(/select-workspace$/);
    // An expired session must return to sign-in even if its cookie is present.
    await sql.query(
      "update auth_sessions set expires_at=now()-interval '1 second' where user_id=$1",
      [unconsentedId],
    );
    await page.goto("/agency/dashboard");
    await expect(page).toHaveURL(/login$/);
    await page.goto("/signup");
    await expect(
      page.getByRole("heading", { name: "Create your account" }),
    ).toBeVisible();
    await post("logout");
    await new Promise((r) => setTimeout(r, 10100));
    await post("login", { email, password }, 400);
    const verifyToken = await message(email, "Verify");
    await post("verify", { token: verifyToken });
    await post("verify", { token: verifyToken }, 400);
    await post("login", { email, password });
    await page.goto("/agency/onboarding");
    await expect(page).toHaveURL(/mfa$/);
    const securityWindowStart = Date.now();
    const setup = await post("enroll", { password });
    await new Promise((r) => setTimeout(r, 10100));
    await post("totp", {
      code: totp(new URL(setup.totpURI).searchParams.get("secret")!),
    });
    const input = {
      name: "Auth Test",
      slug: "t-" + randomUUID(),
      timezone: "UTC",
      currency: "INR",
      intent: randomUUID(),
    };
    const [a, b] = await Promise.all([
      post("onboard", input),
      post("onboard", input),
    ]);
    expect(a.next).toBe(b.next);
    await post("onboard", { ...input, name: "Changed" }, 409);
    if (googleConfigured) {
      // Exercise the actual authenticated OAuth initiation and cancellation
      // without exchanging a provider code or storing provider credentials.
      const { next } = await post("link");
      const authorization = new URL(next);
      expect(authorization.origin).toBe("https://accounts.google.com");
      expect(authorization.searchParams.get("redirect_uri")).toBe(
        baseURL + "/api/auth/callback/google",
      );
      expect(Boolean(authorization.searchParams.get("state"))).toBe(true);
      expect(Boolean(authorization.searchParams.get("code_challenge"))).toBe(true);
      const callback = new URL("/api/auth/callback/google", baseURL);
      callback.searchParams.set("error", "access_denied");
      callback.searchParams.set("state", authorization.searchParams.get("state")!);
      const cancelled = await page.request.get(callback.href, { maxRedirects: 0 });
      expect(cancelled.status()).toBe(307);
      expect(new URL(cancelled.headers().location).pathname).toBe("/login");
      expect((await sql.query(
        "select count(*)::int as count from auth_accounts a join auth_users u on u.id=a.user_id where u.email=$1 and a.provider_id='google'",
        [email],
      )).rows[0].count).toBe(0);
    }
    await page.goto(a.next);
    await expect(page.getByText("No projects available yet.")).toBeVisible();
    await expect(page.getByText("Growth trial")).toBeVisible();
    await expect(page.locator(".atelier-cord-slot")).toHaveCount(0);
    await expect(page.locator(".workspace-bar .theme-toggle .theme-moon")).toBeVisible();
    for (const width of [1600, 768, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(
        page.getByText("Pending quotations", { exact: true }).last(),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      if (width === 320) {
        const theme = await page
          .locator(".workspace-bar .theme-toggle")
          .boundingBox();
        const profile = await page
          .getByRole("button", { name: /Profile/ })
          .boundingBox();
        expect(
          Math.abs(
            theme!.y + theme!.height / 2 - profile!.y - profile!.height / 2,
          ),
        ).toBeLessThan(4);
      }
      await page.screenshot({
        path: test.info().outputPath("agency-" + width + ".png"),
        fullPage: true,
      });
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect
        .soft(scan.violations.map((v) => [v.id, v.nodes[0].target]))
        .toEqual([]);
    }
    await page.setViewportSize({ width: 1600, height: 900 });
    await page
      .locator(".agency-sidebar")
      .getByRole("link", { name: "Projects", exact: true })
      .click();
    await expect(
      page
        .locator(".agency-sidebar")
        .getByRole("link", { name: "Projects", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await expect(
      page
        .locator(".agency-sidebar")
        .getByRole("link", { name: "Dashboard", exact: true }),
    ).toHaveAttribute("aria-current", "location");
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("searchbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Profile/ }).click();
    await expect(
      page.getByRole("menuitem", { name: "Sign out" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(
      page.locator(".segments .sliding-indicator").first(),
    ).toHaveCSS("background-color", "rgb(255, 171, 119)");
    await page.screenshot({
      path: test.info().outputPath("agency-dark.png"),
      fullPage: true,
    });
    await page.goto("/");
    await expect(page.locator(".atelier-cord-slot")).toHaveCount(1);
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.goto(a.next);
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(page.locator(".atelier-cord-slot")).toHaveCount(0);
    await page.getByRole("button", { name: "Switch to light mode" }).click();
    await expect(page.locator("html")).toHaveClass(/light/);

    await expect(page.getByText("No projects available yet.")).toBeVisible();
    const org = new URL(a.next, baseURL).searchParams.get("org");
    expect(
      (
        await sql.query(
          "select plan_code from subscriptions s join subscription_terms t on t.id=s.current_term_id join plan_versions p on p.id=t.plan_version_id where s.org_id=$1 and s.trial_ends_at=s.trial_started_at+interval '14 days'",
          [org],
        )
      ).rows,
    ).toEqual([{ plan_code: "growth" }]);
    const settingsPath = "/agency/settings/organization?org=" + org;
    await page.locator(".agency-sidebar").getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/agency\/settings\/organization/);
    await expect(page.getByRole("heading", { name: "Organization settings" })).toBeVisible();
    await page.getByLabel("Organization name").fill("Auth Test Updated");
    await page.getByLabel("Timezone").selectOption("Europe/London");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Organization settings saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Organization name")).toHaveValue("Auth Test Updated");
    await expect(page.getByLabel("Timezone")).toHaveValue("Europe/London");
    for (const width of [1600, 768, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      expect.soft(scan.violations.map(v => [v.id, v.nodes[0].target])).toEqual([]);
    }
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto("/agency/settings/organization?org=" + randomUUID());
    await expect(page).toHaveURL(/select-workspace$/);
    await page.goto(settingsPath);
    await page.locator(".agency-sidebar").getByRole("link", { name: "Team", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Team and invitations" })).toBeVisible();
    const invitationEmail = randomUUID() + "@example.test";
    await page.getByLabel("Email address").fill(invitationEmail);
    await page.getByLabel("Agency role").selectOption("manager");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText("Invitation saved and sent to the local mail sink.")).toBeVisible();
    const invitationToken = async (previous?: string) => {
      for (let attempt=0;attempt<20;attempt++) {
        const inbox = await (await fetch("http://127.0.0.1:58025/api/v1/messages")).json();
        for (const entry of inbox.messages.filter((m:{To:{Address:string}[];Subject:string})=>m.To[0].Address===invitationEmail&&m.Subject==="Your Ordyn agency invitation")) {
          const detail=await (await fetch("http://127.0.0.1:58025/api/v1/message/"+entry.ID)).json();
          const token=detail.Text.match(/\/invite\/([a-zA-Z0-9_-]+)/)?.[1];
          if(token&&token!==previous) return token as string;
        }
        await page.waitForTimeout(200);
      }
      throw Error("Invitation email missing");
    };
    const firstInvitationToken = await invitationToken();
    await page.getByRole("button", { name: "Resend invitation to " + invitationEmail }).click();
    const nextInvitationToken = await invitationToken(firstInvitationToken);
    expect(nextInvitationToken===firstInvitationToken).toBe(false);
    await expect(page.getByRole("button", { name: "Revoke invitation to " + invitationEmail })).toBeVisible();
    await page.getByRole("button", { name: "Revoke invitation to " + invitationEmail }).click();
    await expect(page.getByText("Invitation closed. Reserved capacity released.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Revoke invitation to " + invitationEmail })).toHaveCount(0);
    expect((await sql.query("select count(*)::int as count from invitations where org_id=$1 and email=$2 and status='revoked'",[org,invitationEmail])).rows[0].count).toBe(2);
    await expect(page.getByRole("button", {name:"Remove "+email,exact:true})).toBeDisabled();
    await expect(page.getByRole("button", {name:"Change role for "+email,exact:true})).toBeDisabled();
    const guestId=randomUUID(),guestEmail=randomUUID()+"@example.test",guestMember=randomUUID(),guestSession=randomUUID();
    await sql.query("BEGIN");
    await sql.query("INSERT INTO auth_users(id,name,email,email_verified) VALUES($1,'Membership guest',$2,true)",[guestId,guestEmail]);
    await sql.query("INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,now()+interval '1 day')",[guestSession,guestId,randomUUID()]);
    await sql.query("INSERT INTO memberships(org_id,id,user_id,role,status,joined_at,created_by) SELECT $1,$2,$3,'contributor','enabled',now(),id FROM auth_users WHERE email=$4",[org,guestMember,guestId,email]);
    await sql.query("SELECT ordyn_private.quota_assert($1,'agency_seats',false)",[org]);
    await sql.query("COMMIT");
    await page.reload();
    await page.getByRole("button",{name:"Change role for "+guestEmail}).click();
    await page.getByLabel("New role").selectOption("manager");
    await page.getByRole("button",{name:"Confirm role change"}).click();
    await expect(page.getByText("manager · enabled",{exact:true})).toBeVisible();
    expect((await sql.query("SELECT count(*)::int AS count FROM auth_sessions WHERE id=$1",[guestSession])).rows[0].count).toBe(0);
    await page.getByRole("button",{name:"Remove "+guestEmail,exact:true}).click();
    await page.getByLabel("Removal reason").fill("Test membership ended");
    await page.getByRole("dialog").evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished.catch(()=>undefined))));
    const dialogScan=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa","wcag22aa"]).analyze();
    expect.soft(dialogScan.violations.map(v=>[v.id,v.nodes[0].target])).toEqual([]);
    await page.getByRole("button",{name:"Confirm removal"}).click();
    await expect(page.getByRole("heading",{name:"Agency members"}).locator("..").getByText("manager · revoked",{exact:true})).toBeVisible();
    await page.waitForTimeout(Math.max(0,62000-(Date.now()-securityWindowStart)));
    await page.getByRole("button",{name:"Restore "+guestEmail,exact:true}).click();
    await page.getByLabel("Restoration reason").fill("Test membership restored");
    await page.getByRole("button",{name:"Confirm restoration"}).click();
    await expect(page.getByRole("heading",{name:"Agency members"}).locator("..").getByText("manager · enabled",{exact:true})).toBeVisible();
    await page.getByLabel("Member search").fill(guestEmail);
    await page.getByRole("button",{name:"Apply filters"}).click();
    await expect(page.getByText(guestEmail,{exact:true})).toBeVisible();
    await expect(page.getByRole("button",{name:"Remove "+email,exact:true})).toHaveCount(0);
    await page.getByRole("button",{name:"Remove "+guestEmail,exact:true}).click();
    await page.getByLabel("Removal reason").fill("Restoration test complete");
    await page.getByRole("button",{name:"Confirm removal"}).click();
    await expect(page.getByRole("heading",{name:"Agency members"}).locator("..").getByText("manager · revoked",{exact:true})).toBeVisible();
    await page.getByRole("link",{name:"Clear filters"}).click();

    expect((await sql.query("SELECT committed,reserved FROM usage_counters WHERE org_id=$1 AND metric='agency_seats'",[org])).rows).toEqual([{committed:"1",reserved:"0"}]);
    for (const width of [1600, 768, 320]) {
      await page.setViewportSize({width,height:900});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      const scan=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa","wcag22aa"]).analyze();
      expect.soft(scan.violations.map(v=>[v.id,v.nodes[0].target])).toEqual([]);
    }
    await page.setViewportSize({width:1600,height:900});
    const planPath = "/agency/settings/billing?org=" + org;
    await page.locator(".agency-sidebar").getByRole("link", { name: "Plan & usage" }).click();
    await expect(page).toHaveURL(new RegExp("/agency/settings/billing"));
    await expect(page.getByRole("heading", { name: "Plan & usage" })).toBeVisible();
    await expect(page.getByText("Active trial", { exact: true })).toBeVisible();
    await expect(page.getByText(/INR 2,499.00 \/ month/)).toBeVisible();
    await expect(page.getByText("1 / 10", { exact: true })).toBeVisible();
    await expect(page.getByText("0 / 50", { exact: true }).last()).toBeVisible();
    await expect(page.getByText("0 GB / 50 GB", { exact: true })).toBeVisible();
    await expect(page.getByText("0 / 250", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Compare plans" })).toBeVisible();
    for (const width of [1600, 768, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      expect.soft(scan.violations.map(v => [v.id, v.nodes[0].target])).toEqual([]);
    }
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(page.getByRole("heading", { name: "Resource usage" })).toBeVisible();
    const darkScan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect.soft(darkScan.violations.map(v => [v.id, v.nodes[0].target])).toEqual([]);
    await page.getByRole("button", { name: "Switch to light mode" }).click();
    await page.setViewportSize({ width: 1600, height: 900 });
    await sql.query("BEGIN");
    const memberTenant = await createTenantFixture(sql, "plan-member");
    await sql.query(
      "insert into memberships(org_id,id,user_id,role,status,joined_at,created_by) select $1,$2,id,'manager','enabled',now(),$3 from auth_users where email=$4",
      [memberTenant.orgId, randomUUID(), memberTenant.identities.owner.actorId, email],
    );
    await sql.query("COMMIT");
    const memberPlan = "/agency/settings/billing?org=" + memberTenant.orgId;
    await page.goto("/agency/settings/team?org=" + memberTenant.orgId);
    await expect(page.getByRole("heading", { name: "Ownership offers" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Agency members" })).toHaveCount(0);
    await page.goto("/agency/settings/organization?org=" + memberTenant.orgId);
    await expect(page.getByRole("heading", { name: "Organization settings unavailable" })).toBeVisible();
    await page.goto(memberPlan);
    await expect(page.getByRole("heading", { name: "Plan unavailable" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Compare plans" })).toHaveCount(0);
    const subscription = randomUUID(), term = randomUUID();
    const start = new Date(Date.now() - 15 * 86400000), end = new Date(start.getTime() + 14 * 86400000);
    await sql.query("BEGIN");
    await sql.query("insert into subscriptions(org_id,id,status,trial_started_at,trial_ends_at,current_term_id) values($1,$2,'trialing',$3,$4,$5)", [memberTenant.orgId, subscription, start, end, term]);
    await sql.query("insert into subscription_terms(org_id,id,subscription_id,plan_version_id,mode,period_start,period_end,effective_at) select $1,$2,$3,id,'trial',$4,$5,$4 from plan_versions where plan_code='growth' order by revision desc limit 1", [memberTenant.orgId, term, subscription, start, end]);
    await sql.query("COMMIT");
    await page.goto(memberPlan);
    await expect(page.getByText("Expired", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Restricted access" })).toBeVisible();
    await expect(page.getByText(/Usage unavailable/)).toHaveCount(4);
    await expect(page.getByText(/Contact your organization owner/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Compare plans" })).toHaveCount(0);
    // Simulate paid fixture terms in the isolated database, without billing calls.
    for (const target of [org, memberTenant.orgId]) {
      const paidTerm = randomUUID();
      await sql.query("BEGIN");
      await sql.query(`insert into subscription_terms(org_id,id,subscription_id,plan_version_id,price_id,mode,period_start,period_end,effective_at,supersedes_term_id)
        select s.org_id,$2,s.id,v.id,p.id,'paid',now(),now()+interval '30 days',now(),s.current_term_id
        from subscriptions s join plan_versions v on v.plan_code='growth'
        join plan_prices p on p.plan_version_id=v.id and p.region='india'
        where s.org_id=$1 order by v.revision desc,p.price_revision desc limit 1`, [target, paidTerm]);
      await sql.query("update subscriptions set current_term_id=$2,status='active' where org_id=$1", [target,paidTerm]);
      await sql.query("COMMIT");
    }
    await page.goto(planPath);
    await expect(page.getByText("Active subscription", { exact: true })).toBeVisible();
    await expect(page.getByText("Current term price (owner only)")).toBeVisible();
    await expect(page.getByText(/INR.*2,499/).last()).toBeVisible();
    await page.goto(memberPlan);
    await expect(page.getByText("Active subscription", { exact: true })).toBeVisible();
    await expect(page.getByText("Current term price (owner only)")).toHaveCount(0);
    await expect(page.getByText(/INR.*2,499/)).toHaveCount(0);
    await page.goto("/agency/settings/billing?org=" + randomUUID());
    await expect(page).toHaveURL(/select-workspace$/);
    await page.goto("/account");
    await expect(page.locator(".theme-toggle")).toHaveCount(1);
    await expect(page.getByRole("heading",{name:"Profile and preferences"})).toBeVisible();
    await page.getByLabel("Display name").fill("Updated Local Owner");
    await page.getByLabel("Saved appearance").selectOption("dark");
    await page.getByLabel("Send optional review reminder emails").check();
    await page.getByRole("button",{name:"Save preferences"}).click();
    await expect(page.getByText("Account preferences saved.")).toBeVisible();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.reload();
    await expect(page.getByLabel("Display name")).toHaveValue("Updated Local Owner");
    await expect(page.getByLabel("Saved appearance")).toHaveValue("dark");
    await expect(page.getByLabel("Send optional review reminder emails")).toBeChecked();
    for(const width of [1600,768,320]){
      await page.setViewportSize({width,height:900});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      const scan=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa","wcag22aa"]).analyze();
      expect.soft(scan.violations.map(v=>[v.id,v.nodes[0].target])).toEqual([]);
    }
    await page.setViewportSize({width:1600,height:900});
    // Simulate a new device's unsaved appearance while retaining the authenticated session.
    await page.evaluate(()=>{localStorage.removeItem("ordyn-account-theme-version");localStorage.removeItem("ordyn-theme");});
    await page.goto(a.next);
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(page.getByRole("heading",{name:/Welcome, Updated/})).toBeVisible();
    await page.getByRole("button",{name:"Switch to light mode"}).click();
    await expect(page.locator("html")).toHaveClass(/light/);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/light/);
    await page.goto("/account");
    await expect(page.getByLabel("Saved appearance")).toHaveValue("dark");

    await expect(page.locator(".atelier-cord-slot")).toHaveCount(0);
    await page.goto("/agency/dashboard?org=" + randomUUID());
    await expect(page).toHaveURL(/select-workspace$/);
    await expect(page.locator(".theme-toggle")).toHaveCount(0);
    await sql.query(
      "update auth_sessions set created_at=now()-interval '11 minutes' where user_id=(select id from auth_users where email=$1)",
      [email],
    );
    await post("onboard", input, 403);
    await post("link", {}, 403);
    await post("logout");
    await page.goto(planPath);
    await expect(page).toHaveURL(/login$/);
    await post("forgot", { email });
    const reset = await message(email, "Reset");
    const changed = randomBytes(24).toString("hex");
    await post("reset", { token: reset, password: changed });
    await post("reset", { token: reset, password: changed }, 400);
    await new Promise((r) => setTimeout(r, 10100));
    expect((await post("login", { email, password: changed })).next).toBe(
      "/mfa",
    );
    await page.goto(a.next);
    await expect(page).toHaveURL(/login$/);
    await post("backup", { code: setup.backupCodes[0] });
    await page.goto(a.next);
    await expect(page.getByText("No projects available yet.")).toBeVisible();
    const directoryWindow=Date.now();
    await page.getByRole("link",{name:"New Project",exact:true}).click();
    await page.getByRole("button",{name:"New Project",exact:true}).click();
    const create=page.getByRole("dialog");
    await create.getByLabel("Project title").fill("Browser project");
    await create.getByLabel("Client name").fill("Browser client");
    await create.getByLabel("Currency").selectOption("USD");
    await create.getByRole("button",{name:"Create project",exact:true}).click();
    await expect(page.getByRole("status").filter({hasText:"Project created."})).toBeVisible();
    await expect(page.getByRole("cell",{name:"Browser project"})).toBeVisible();
    await page.getByRole("link",{name:"Browser project",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Browser project"})).toBeVisible();
    await page.getByLabel("Project title").fill("Updated browser project");
    await page.getByRole("button",{name:"Save changes",exact:true}).click();
    await expect(page.getByRole("status").filter({hasText:"Record updated."})).toBeVisible();
    await expect(page.getByRole("heading",{name:"Updated browser project"})).toBeVisible();
    await page.locator(".agency-sidebar").getByRole("link",{name:"Clients",exact:true}).click();
    await expect(page.getByRole("cell",{name:"Browser client"})).toBeVisible();
    await page.getByRole("link",{name:"Browser client",exact:true}).click();
    await page.getByRole("button",{name:"Add contact",exact:true}).click();
    const contactDialog=page.getByRole("dialog");
    const clientEmail=randomUUID()+"@example.test";
    await contactDialog.getByLabel("Name",{exact:true}).fill("Browser contact");
    await contactDialog.getByLabel("Email",{exact:true}).fill(clientEmail);
    await contactDialog.getByRole("button",{name:"Confirm",exact:true}).click();
    await expect(page.getByText(clientEmail,{exact:false})).toBeVisible();
    await page.locator(".agency-sidebar").getByRole("link",{name:"Projects",exact:true}).click();
    await page.getByRole("link",{name:"Updated browser project",exact:true}).click();
    await page.getByRole("button",{name:"Invite client",exact:true}).click();
    const inviteDialog=page.getByRole("dialog");
    await inviteDialog.getByRole("combobox",{name:"Contact",exact:true}).selectOption({label:"Browser contact ("+clientEmail+")"});
    await inviteDialog.getByRole("button",{name:"Confirm",exact:true}).click();
    await expect(page.getByText("Invitation saved and sent to the local mail sink.")).toBeVisible();
    await expect(page.getByText("Browser contact · pending",{exact:true})).toBeVisible();
    for(const width of [1600,768,320]){
      await page.setViewportSize({width,height:900});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      const scan=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa","wcag22aa"]).analyze();
      expect.soft(scan.violations.map(v=>[v.id,v.nodes[0].target])).toEqual([]);
    }
    await page.setViewportSize({width:1600,height:900});
    await sql.query("BEGIN");
    const tenant = await createTenantFixture(sql);
    await sql.query("COMMIT");
    const access = randomUUID(),
      contact = randomUUID(),
      owner = tenant.identities.owner.actorId;
    await sql.query(
      "insert into client_contacts(org_id,id,client_id,email,name,status,created_by) values($1,$2,$3,$4,'Guest','invited',$5)",
      [tenant.orgId, contact, tenant.clientId, email, owner],
    );
    await sql.query(
      "insert into project_client_access(org_id,project_id,id,client_id,contact_id,role,granted_by,granted_at) values($1,$2,$3,$4,$5,'reviewer',$6,now())",
      [tenant.orgId, tenant.projectId, access, tenant.clientId, contact, owner],
    );
    // Settings saves share the approved secure-action budget with invitations.
    // Let the earlier onboarding/security window expire without changing the limiter.
    await page.waitForTimeout(Math.max(0, 62000 - (Date.now() - directoryWindow)));
    for (const state of ["expired", "revoked", "mismatch", "pending"]) {
      const raw = randomBytes(32).toString("base64url");
      await sql.query(
        `insert into invitations(org_id,id,kind,email,project_id,project_client_access_id,token_digest,expires_at,status,created_by,revoked_at)
 values($1,$2,'client',$3,$4,$5,$6,now()+interval '1 hour',$7,$8,case when $7='revoked' then now() end)`,
        [
          tenant.orgId,
          randomUUID(),
          state === "mismatch" ? "other@example.test" : email,
          tenant.projectId,
          access,
          createHash("sha256").update(raw).digest(),
          state === "mismatch" ? "pending" : state,
          owner,
        ],
      );
      await page.request.get("/invite/" + raw);
      const result = await post(
        "accept",
        { accepted: true },
        state === "pending" ? 200 : 409,
      );
      if (state === "mismatch")
        await sql.query(
          "update invitations set status='revoked',revoked_at=now() where org_id=$1 and status='pending'",
          [tenant.orgId],
        );
      if (state === "pending") {
        await page.goto(result.next);
        await expect(page.getByText("Assigned projects")).toBeVisible();
        await expect(page.locator(".atelier-cord-slot")).toHaveCount(0);
        await expect(page.locator(".workspace-bar .theme-toggle .theme-moon")).toBeVisible();
        await page.screenshot({
          path: test.info().outputPath("client.png"),
          fullPage: true,
        });
        await expect(
          page.getByText(/Illustrative assigned project/),
        ).toBeVisible();
        await expect(page.getByText(/unassigned project/)).toHaveCount(0);
        await page.goto("/agency/settings/billing?org=" + tenant.orgId);
        await expect(page).toHaveURL(/select-workspace$/);
        await page.request.get("/invite/" + raw);
        expect((await post("accept", { accepted: true })).next).toBe(
          result.next,
        );
        await sql.query(
          "update project_client_access set revoked_at=now() where org_id=$1 and id=$2",
          [tenant.orgId, access],
        );
        await page.goto(result.next);
        await expect(page).toHaveURL(/select-workspace$/);
      }
    }
    // The expanded link checks consume the same per-minute sensitive-action
    // allowance as onboarding and session revocation. Allow that window to expire.
    await page.waitForTimeout(Math.max(0, 61_000 - (Date.now() - securityWindowStart)));
    await post("all");
    expect(
      (
        await page.request.post("/api/auth/accept", {
          headers: { origin: baseURL! },
          data: { accepted: true },
        })
      ).status(),
    ).toBe(401);
    await page.goto("/account");
    await expect(page).toHaveURL(/login$/);
    await new Promise((r) => setTimeout(r, 10100));
    await post("login", { email, password: changed });
    await post("backup", { code: setup.backupCodes[0] }, 400);
    await page.goto(a.next);
    await expect(page).toHaveURL(/login$/);
    await post("forgot", { email: "unknown-" + email });
    await post("forgot", { email: "unknown-" + email });
    await post("forgot", { email: "unknown-" + email }, 429);
  } finally {
    await sql.end();
  }
});

test("ownership offer and recipient acceptance through the agency workspace",async({ page, browser, baseURL })=>{
  test.setTimeout(150000);
  const recipientContext=await browser.newContext({baseURL});
  const recipientPage=await recipientContext.newPage();
  async function post(target:Page,action:string,data:object={}){
    const response=await target.request.post("/api/auth/"+action,{data,headers:{origin:baseURL!}});
    expect(response.status(),action).toBe(200);
    return (await response.json()).data;
  }
  async function account(target:Page,name:string){
    const email=randomUUID()+"@example.test",password=randomBytes(24).toString("hex");
    await post(target,"signup",{name,email,password,accepted:true});
    await post(target,"verify",{token:await message(email,"Verify")});
    await post(target,"login",{email,password});
    const setup=await post(target,"enroll",{password});
    await target.waitForTimeout(10100);
    await post(target,"totp",{code:totp(new URL(setup.totpURI).searchParams.get("secret")!)});
    return {email,password};
  }
  try{
    // Both browsers share the approved loopback proof limiter.
    const owner=await account(page,"Transfer Owner");
    const recipient=await account(recipientPage,"Transfer Recipient");
    const workspace=await post(page,"onboard",{name:"Transfer Test",slug:"transfer-"+randomUUID(),timezone:"UTC",currency:"USD",intent:randomUUID()});
    const org=new URL(workspace.next,baseURL).searchParams.get("org")!;
    const teamPath="/agency/settings/team?org="+org;
    await page.goto("/agency/settings/organization?org="+org);
    await page.getByLabel("Choose logo").setInputFiles({name:"verified-logo.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a8sAAAAASUVORK5CYII=","base64")});
    await page.getByRole("button",{name:"Upload logo",exact:true}).click();
    await expect(page.getByText("File uploaded. It remains private until scanning succeeds.")).toBeVisible();
    for(let attempt=0;attempt<5;attempt++){
      await promisify(execFile)(process.execPath,["scripts/scanner-local.mjs"],{env:{...process.env,APP_URL:baseURL!,ORDYN_AUTH_TEST:"1",ORDYN_CLAMD_PORT:process.env.ORDYN_CLAMD_PORT??"53310"},timeout:120000});
      await page.getByRole("button",{name:"Refresh scan status"}).click();
      await expect(page.getByRole("button",{name:"Refresh scan status"})).toBeEnabled();
      if(await page.getByRole("button",{name:"Use logo",exact:true}).count())break;
    }
    await page.getByRole("button",{name:"Use logo",exact:true}).click();
    await expect(page.getByText("Organization logo saved.")).toBeVisible();
    const download=page.waitForResponse(response=>response.url().includes("/api/v1/files/")&&response.request().isNavigationRequest());
    await page.getByRole("button",{name:"View current logo"}).click();
    const response=await download;expect(response.status()).toBe(200);expect(response.headers()["cache-control"]).toBe("no-store");
    await page.waitForURL(/\/api\/v1\/files\/.*\/content/);
    await page.waitForLoadState("load");
    await page.goto(teamPath);
    await page.getByLabel("Email address").fill(recipient.email);
    await page.getByLabel("Agency role").selectOption("manager");
    await page.getByRole("button",{name:"Send invitation"}).click();
    await expect(page.getByText("Invitation saved and sent to the local mail sink.")).toBeVisible();
    const inbox=await (await fetch("http://127.0.0.1:58025/api/v1/messages")).json();
    const invite=inbox.messages.find((entry:{To:{Address:string}[];Subject:string})=>entry.To[0].Address===recipient.email&&entry.Subject==="Your Ordyn agency invitation");
    expect(invite).toBeTruthy();
    const detail=await (await fetch("http://127.0.0.1:58025/api/v1/message/"+invite.ID)).json();
    const inviteToken=detail.Text.match(/\/invite\/([a-zA-Z0-9_-]+)/)?.[1];
    expect(Boolean(inviteToken)).toBe(true);
    await recipientPage.request.get("/invite/"+inviteToken);
    await post(recipientPage,"accept",{accepted:true});
    await page.reload();
    await page.getByLabel("New owner").selectOption({label:"Transfer Recipient ("+recipient.email+")"});
    await page.getByRole("button",{name:"Offer ownership"}).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const scan=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa","wcag22aa"]).analyze();
    expect(scan.violations.map(v=>v.id)).toEqual([]);
    await page.getByRole("button",{name:"Confirm offer"}).click();
    await expect(page.getByText("Ownership offer saved and sent to the local mail sink.")).toBeVisible();
    const offerInbox=await (await fetch("http://127.0.0.1:58025/api/v1/messages")).json();
    const offerMessage=offerInbox.messages.find((entry:{To:{Address:string}[];Subject:string})=>entry.To[0].Address===recipient.email&&entry.Subject==="Ordyn ownership transfer offer");
    expect(Boolean(offerMessage)).toBe(true);
    const offerDetail=await (await fetch("http://127.0.0.1:58025/api/v1/message/"+offerMessage.ID)).json();
    expect(offerDetail.Text).toContain(teamPath);

    await expect(page.getByText("owner · enabled",{exact:true})).toBeVisible();
    await recipientPage.goto(teamPath.replace("/settings/team","/notifications"));
    await expect(recipientPage.getByRole("heading",{name:"Notifications"})).toBeVisible();
    await expect(recipientPage.getByText("Ownership transfer · Unread",{exact:true})).toBeVisible();
    await recipientPage.getByRole("button",{name:"Mark read",exact:true}).click();
    await expect(recipientPage.getByText("Ownership transfer · Read",{exact:true})).toBeVisible();
    await recipientPage.getByRole("link",{name:"Open record",exact:true}).click();
    await expect(recipientPage.getByRole("heading",{name:"Ownership offers"})).toBeVisible();
    await expect(recipientPage.getByRole("heading",{name:"Agency members"})).toHaveCount(0);
    await recipientPage.setViewportSize({width:320,height:800});
    expect(await recipientPage.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
    await recipientPage.getByRole("button",{name:"Accept ownership"}).click();
    await expect(recipientPage.getByRole("heading",{name:"Accept organization ownership"})).toBeVisible();
    await recipientPage.getByRole("button",{name:"Confirm acceptance"}).click();
    await expect(recipientPage).toHaveURL(/\/login$/);
    await page.goto(teamPath);
    await expect(page).toHaveURL(/\/login$/);
    // Reauthentication and resulting role/seat state are verified in database integration tests.
    expect(owner.email).toBeTruthy();
  }finally{await recipientContext.close();}
});

test("published scope is accepted and deliverable review is completed through workspace UI", async ({page,browser,baseURL})=>{
  test.setTimeout(240000);
  page.setDefaultTimeout(15000);
  const clientContext=await browser.newContext({baseURL});
  const client=await clientContext.newPage();
  async function post(target:Page,action:string,data:object){
    const response=await target.request.post("/api/auth/"+action,{data,headers:{origin:baseURL!}});
    expect(response.status(),action).toBe(200);
    return (await response.json()).data;
  }
  async function account(target:Page,name:string){
    const email=randomUUID()+"@example.test",password=randomBytes(24).toString("hex");
    await post(target,"signup",{name,email,password,accepted:true});
    await post(target,"verify",{token:await message(email,"Verify")});
    await post(target,"login",{email,password});
    return {email,password};
  }
  try{
    const owner=await account(page,"Scope Owner");
    const setup=await post(page,"enroll",{password:owner.password});
    await page.waitForTimeout(10100);
    await post(page,"totp",{code:totp(new URL(setup.totpURI).searchParams.get("secret")!)});
    const contact=await account(client,"Scope Client");
    const workspace=await post(page,"onboard",{name:"Scope Browser",slug:"scope-"+randomUUID(),timezone:"UTC",currency:"USD",intent:randomUUID()});
    const org=new URL(workspace.next,baseURL).searchParams.get("org")!;
    await page.goto(workspace.next);
    await page.getByRole("link",{name:"New Project",exact:true}).click();
    await page.getByRole("button",{name:"New Project",exact:true}).click();
    let dialog=page.getByRole("dialog");
    await dialog.getByLabel("Project title").fill("Scope project");
    await dialog.getByLabel("Client name").fill("Scope client");
    await dialog.getByLabel("Currency").selectOption("USD");
    await dialog.getByRole("button",{name:"Create project"}).click();
    await expect(page.getByRole("status").filter({hasText:"Project created."})).toBeVisible();
    await page.locator(".agency-sidebar").getByRole("link",{name:"Clients",exact:true}).click();
    await page.getByRole("link",{name:"Scope client",exact:true}).click();
    await page.getByRole("button",{name:"Add contact",exact:true}).click();
    dialog=page.getByRole("dialog");
    await dialog.getByLabel("Name",{exact:true}).fill("Scope Client");
    await dialog.getByLabel("Email",{exact:true}).fill(contact.email);
    await dialog.getByRole("button",{name:"Confirm",exact:true}).click();
    await expect(page.getByText(contact.email)).toBeVisible();
    await page.locator(".agency-sidebar").getByRole("link",{name:"Projects",exact:true}).click();
    await page.getByRole("link",{name:"Scope project",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Scope project",exact:true})).toBeVisible();
    const projectUrl=new URL(page.url());
    const project=projectUrl.pathname.split("/").at(-1)!;
    await page.getByRole("button",{name:"Invite client",exact:true}).click();
    dialog=page.getByRole("dialog");
    await dialog.getByRole("combobox",{name:"Contact",exact:true}).selectOption({label:"Scope Client ("+contact.email+")"});
    await dialog.getByRole("combobox",{name:"Role",exact:true}).selectOption("approver");
    await dialog.getByRole("button",{name:"Confirm",exact:true}).click();
    await expect(page.getByText("Invitation saved and sent to the local mail sink.")).toBeVisible();
    const inbox=await (await fetch("http://127.0.0.1:58025/api/v1/messages")).json();
    const invite=inbox.messages.find((entry:{To:{Address:string}[];Subject:string})=>entry.To[0].Address===contact.email&&entry.Subject==="Your Ordyn project invitation");
    expect(Boolean(invite)).toBe(true);
    const detail=await (await fetch("http://127.0.0.1:58025/api/v1/message/"+invite.ID)).json();
    const token=detail.Text.match(/\/invite\/([a-zA-Z0-9_-]+)/)?.[1];
    expect(Boolean(token)).toBe(true);
    await client.request.get("/invite/"+token);
    await post(client,"accept",{accepted:true});
    await page.reload();
    await page.getByRole("button",{name:"Designate approver",exact:true}).first().click();
    dialog=page.getByRole("dialog");
    await dialog.getByRole("combobox",{name:"Approver",exact:true}).selectOption({label:"Scope Client"});
    await dialog.getByLabel("Reason").fill("Authorized commercial representative");
    await dialog.getByRole("button",{name:"Confirm",exact:true}).click();
    await expect(page.getByRole("button",{name:"Replace designation",exact:true})).toBeVisible();
    await page.getByRole("button",{name:"Designate approver",exact:true}).click();
    dialog=page.getByRole("dialog");
    await dialog.getByRole("combobox",{name:"Approver",exact:true}).selectOption({label:"Scope Client"});
    await dialog.getByLabel("Reason").fill("Authorized deliverable representative");
    await dialog.getByRole("button",{name:"Confirm",exact:true}).click();
    await expect(page.getByRole("button",{name:"Replace designation",exact:true})).toHaveCount(2);
    await page.getByRole("link",{name:"Scope agreement",exact:true}).click();
    await page.getByRole("button",{name:"New draft"}).click();
    await page.getByLabel("summary",{exact:true}).fill("Website redesign");
    await page.getByLabel("inclusions",{exact:true}).first().fill("Website");
    await page.getByLabel("exclusions",{exact:true}).first().fill("Hosting");
    await page.getByLabel("Agreed start").fill("2027-01-01");
    await page.getByLabel("Agreed end").fill("2027-03-01");
    await page.getByLabel("Net project value (USD)").fill("1250.00");
    await page.getByLabel("Name",{exact:true}).fill("Design");
    await page.getByLabel("Acceptance criteria").fill("One approved design");
    await page.getByLabel("Revision allowance").fill("2");
    await page.getByRole("button",{name:"Save draft"}).click();
    await expect(page.getByRole("button",{name:"Publish proposal"})).toBeVisible();
    await page.getByRole("button",{name:"Publish proposal"}).click();
    await page.getByRole("button",{name:"Confirm publication"}).click();
    await expect(page.getByText("Proposal published. Approval notification queued.")).toBeVisible();
    await client.goto("/client/projects/"+project+"/scope?org="+org);
    await expect(client.getByRole("button",{name:"Approve scope"})).toBeVisible();
    await client.setViewportSize({width:320,height:900});
    expect(await client.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
    await client.getByRole("button",{name:"Approve scope"}).click();
    const review=client.getByRole("dialog");
    await review.getByRole("checkbox").check();
    const scan=await new AxeBuilder({page:client}).withTags(["wcag2a","wcag2aa","wcag21aa","wcag22aa"]).analyze();
    expect(scan.violations.map(v=>v.id)).toEqual([]);
    await review.getByRole("button",{name:"Confirm decision"}).click();
    await expect(client.getByRole("heading",{name:"Decision receipt"})).toBeVisible();
    await page.reload();
    await expect(page.getByRole("link",{name:"Effective version 1"})).toBeVisible();
    await expect(page.getByText("USD 1250.00",{exact:true})).toBeVisible();
    // Clear the approved secure-action window for the separate submission journey.
    await page.waitForTimeout(62000);
    await page.getByRole("link",{name:"Open deliverables"}).click();
    await page.getByRole("link",{name:"Design",exact:true}).click();
    await page.getByRole("button",{name:"New submission"}).click();
    await page.getByLabel("Submission notes").fill("Design for client review");
    await page.getByLabel("Asset label").fill("Design reference");
    await page.getByLabel("External URL").fill("https://example.invalid/design");
    await page.getByRole("button",{name:"Add link"}).click();
    await page.getByRole("button",{name:"Save submission draft"}).click();
    await expect(page.getByRole("heading",{name:"Edit submission draft"})).toBeVisible();
    await page.getByLabel("Private asset (up to 25 MB)").setInputFiles({name:"verified-design.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a8sAAAAASUVORK5CYII=","base64")});
    await page.getByRole("button",{name:"Upload private asset"}).click();
    await expect(page.getByText("File uploaded. Save the draft to link the asset, then wait for scanning.")).toBeVisible();
    await page.getByRole("button",{name:"Save submission draft"}).click();
    await expect(page.getByText("Saved.",{exact:true})).toBeVisible();
    await expect(page.getByText("verified-design.png",{exact:true})).toBeVisible();
    const submissionPath=new URL(page.url()).pathname;
    await client.goto(submissionPath.replace("/agency/","/client/")+"?org="+org);
    await expect(client.getByRole("heading",{name:"Deliverables unavailable"})).toBeVisible();
    for(let attempt=0;attempt<5;attempt++){
      await promisify(execFile)(process.execPath,["scripts/scanner-local.mjs"],{env:{...process.env,APP_URL:baseURL!,ORDYN_AUTH_TEST:"1",ORDYN_CLAMD_PORT:process.env.ORDYN_CLAMD_PORT??"53310"},timeout:120000});
      await page.getByRole("button",{name:"Refresh scan status"}).click();
      await page.waitForTimeout(500);
      if(await page.getByRole("button",{name:"Publish submission"}).count())break;
    }
    await page.getByRole("button",{name:"Publish submission"}).click();
    await page.getByRole("button",{name:"Confirm publish"}).click();
    await expect(page.getByRole("button",{name:"Withdraw submission"})).toBeVisible();
    await client.goto("/client/approvals?org="+org);
    await client.getByRole("link",{name:"Open review"}).click();
    await expect(client.getByRole("button",{name:"Approve submission"})).toBeVisible();
    const downloadPromise=client.waitForEvent("download");
    await client.getByRole("button",{name:"Download private asset"}).click();
    const download=await downloadPromise;expect(download.suggestedFilename()).toBe("verified-design.png");
    await client.getByLabel("Feedback type").selectOption("revision_request");
    await client.getByLabel("Feedback",{exact:true}).fill("Clarify layout");
    await client.getByRole("button",{name:"Add feedback"}).click();
    await expect(client.getByText("Clarify layout",{exact:true})).toBeVisible();
    await page.reload();
    await page.getByLabel("Visibility").selectOption("internal");
    await page.getByLabel("Feedback",{exact:true}).fill("Private agency assessment");
    await page.getByRole("button",{name:"Add feedback"}).click();
    await expect(page.getByRole("paragraph").filter({hasText:"Private agency assessment"})).toBeVisible();
    await page.getByRole("combobox",{name:"Add feedback item"}).selectOption({label:"Clarify layout"});
    await page.getByLabel("Classification").selectOption("included");
    await page.getByRole("button",{name:"Save round draft"}).click();
    await expect(page.getByRole("button",{name:"Confirm round"})).toBeVisible();
    await page.getByRole("button",{name:"Confirm round"}).click();
    await expect(page.getByText("Included rounds consumed: 1. Remaining: 1.")).toBeVisible();
    await client.reload();
    await expect(client.getByText("Private agency assessment",{exact:true})).toHaveCount(0);
    await expect(client.getByText("Included rounds consumed: 1. Remaining: 1.")).toBeVisible();
    expect(await client.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
    await client.getByRole("button",{name:"Approve submission"}).click();
    await client.getByRole("dialog").getByRole("checkbox").check();
    const deliveryScan=await new AxeBuilder({page:client}).withTags(["wcag2a","wcag2aa","wcag21aa","wcag22aa"]).analyze();
    expect(deliveryScan.violations.map(v=>v.id)).toEqual([]);
    await client.getByRole("button",{name:"Confirm approve"}).click();
    await expect(client.getByRole("heading",{name:"Decision receipt"})).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button",{name:"New correction authorization"})).toBeVisible();
  }finally{await clientContext.close();}
});
