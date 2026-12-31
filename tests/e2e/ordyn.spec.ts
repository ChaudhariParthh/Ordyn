import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { screens } from "../../src/components/screens";

test("all illustrative screens reflow and render at phone width", async ({
  page,
}) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 320, height: 740 });
  const paths = [
    "/solutions",
    "/solutions/web",
    "/features",
    "/pricing",
    "/mfa",
    "/forgot-password",
    "/verify-email",
    "/resend",
    "/login",
  ];
  for (const client of [true, false]) {
    for (const key of Object.keys(screens(client)))
      paths.push("/preview/" + (client ? "client" : "agency") + "/" + key);
  }
  for (const path of paths) {
    expect((await page.goto(path))?.status(), path).toBe(200);
    await expect(page.locator("main h1"), path).toBeVisible();
    expect
      .soft(
        await page.evaluate(() => document.documentElement.scrollWidth),
        path,
      )
      .toBe(320);
  }
});

test("marketing, search, filters and client boundaries", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Who is Ordyn for?" }).click();
  await expect(page.getByText(/Agencies and service firms/)).toBeVisible();
  await page.getByLabel("Billing region").selectOption("IN");
  await expect(page.getByText("₹2,499", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: /Explore agency dashboard/ }).click();
  await expect(
    page.getByRole("heading", { name: "Pending quotations" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Completed 1/ }).click();
  await expect(page.getByText("Crestwood Product Site")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Completed 1/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.locator(".segments[data-sliding=true]").first(),
  ).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox").fill("new project");
  await page.getByRole("dialog").getByText("New Project").click();
  await expect(
    page.getByRole("button", { name: "Create project" }),
  ).toBeDisabled();
  await page.goto("/preview/client/dashboard");
  await page.getByRole("link", { name: "Homepage" }).click();
  await expect(
    page.getByRole("heading", { name: "Homepage · v2" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole("button", { name: "Navigation" }).click();
  await page.getByRole("menuitem", { name: "Changes" }).click();
  await page.getByText("Change orders", { exact: true }).click();
  await page.getByText("Review sample quote").click();
  await page
    .getByRole("button", { name: /Preview · Approve change order/ })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Approve change order" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  expect((await page.goto("/preview/client/revenue"))?.status()).toBe(404);
});
test("review layouts", async ({ page }, info) => {
  test.setTimeout(180000);
  for (const [name, path, width, height] of [
    ["home", "/", 1024, 1536],
    ["dashboard", "/preview/agency/dashboard", 1672, 941],
    ["client", "/preview/client/dashboard", 1280, 900],
    ["login", "/login", 1024, 800],
    ["signup", "/signup", 375, 900],
    ["finance", "/preview/agency/financials", 1440, 900],
    ["scope", "/preview/client/agreement", 375, 800],
    ["orders", "/preview/agency/orders", 1280, 800],
  ] as const) {
    await page.goto(path);
    await page.emulateMedia({ colorScheme: "light" });
    await page.evaluate(() => document.fonts.ready);
    for (const w of [width, 320, 768]) {
      await page.setViewportSize({ width: w, height });
      await page.emulateMedia({
        colorScheme: w === 768 ? "dark" : "light",
        reducedMotion: "reduce",
      });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth), {
          message: path,
        })
        .toBe(w);
      if (w !== 768)
        await page.screenshot({
          path: info.outputPath(name + "-" + w + ".png"),
          fullPage: true,
        });
      {
        const result = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect
          .soft(
            result.violations.map((v) => [v.id, v.nodes[0].target]),
            path,
          )
          .toEqual([]);
      }
    }
  }
});
test("preview navigation has valid destinations", () => {
  for (const client of [true, false]) {
    const pages = screens(client);
    for (const p of Object.values(pages)) {
      for (const id of [
        ...Object.values(p.links ?? {}),
        ...(p.targets ?? []).slice(0, p.rows?.length),
      ])
        expect(Object.hasOwn(pages, id), id).toBeTruthy();
    }
  }
});

test("persistent selection traces follow routes and respect motion preferences", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/preview/agency/dashboard");
  const sidebar = page.locator(".agency-sidebar nav");
  const trace = sidebar.locator(".sliding-indicator");
  await expect(trace).toBeVisible();
  await trace.evaluate((el) => el.setAttribute("data-test-persistent", "yes"));
  await sidebar.getByRole("link", { name: "Projects", exact: true }).click();
  await expect(page).toHaveURL(/projects$/);
  await expect(trace).toHaveAttribute("data-test-persistent", "yes");
  await expect(
    sidebar.getByRole("link", { name: "Projects", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  const sample = await trace.evaluate(async (el) => {
    const duration = el.getAnimations()[0]?.effect?.getTiming().duration;
    const start = performance.now();
    let frames = 0;
    while (performance.now() - start < 400) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      frames++;
    }
    return {
      duration,
      fps: Math.round((1000 * frames) / (performance.now() - start)),
    };
  });
  console.log("Sidebar animation sample", sample);
  await page.screenshot({ path: info.outputPath("agency-trace-light.png") });
  await sidebar.getByRole("link", { name: "Revenue", exact: true }).hover();
  await expect(
    sidebar.getByRole("link", { name: "Projects", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(
    sidebar.getByRole("link", { name: "Dashboard", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await sidebar.getByRole("link", { name: "Revenue", exact: true }).click();
  await sidebar
    .getByRole("link", { name: "Change Orders", exact: true })
    .click();
  await sidebar.getByRole("link", { name: "Projects", exact: true }).click();
  await expect(
    sidebar.getByRole("link", { name: "Projects", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(trace).toHaveCount(1);
  await expect(trace).toHaveAttribute("data-test-persistent", "yes");
  await page.goto("/preview/agency/project0");
  await expect(
    sidebar.getByRole("link", { name: "Projects", exact: true }),
  ).toHaveAttribute("aria-current", "location");
  await page.goto("/preview/client/project0");
  const tabs = page.locator(".client-nav");
  await tabs.getByRole("link", { name: "Scope", exact: true }).click();
  await expect(
    tabs.getByRole("link", { name: "Scope", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(tabs.getByRole("link", { name: "Scope", exact: true })).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect.poll(() => tabs.locator(".sliding-indicator").evaluate(el =>
    el.getAnimations().some(animation => animation.playState === "running")
  )).toBe(false);
  await page.screenshot({ path: info.outputPath("client-tabs.png") });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await tabs.getByRole("link", { name: "Changes", exact: true }).click();
  await expect(
    tabs.getByRole("link", { name: "Changes", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  expect(
    await tabs
      .locator(".sliding-indicator")
      .evaluate((el) => el.getAnimations().length),
  ).toBe(0);
  await page.goto("/");
  await page.getByRole("button", { name: "Product", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Features" })).toBeVisible();
  await expect(
    page
      .locator(".paper header nav button.menu-trigger")
      .filter({ hasText: "Product" }),
  ).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.screenshot({ path: info.outputPath("product-menu.png") });
});
