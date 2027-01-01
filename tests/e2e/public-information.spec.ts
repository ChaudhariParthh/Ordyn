import { expect, test } from "@playwright/test";

test("public footer, information pages and legal drafts", async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const footer = page.locator(".paper > footer");
  await expect(page.locator(".closing h2")).toHaveText("Turn clear commitments into consistent revenue.");
  await expect(page.locator(".policies .demo-disclosure")).toBeVisible();
  await expect(footer.getByRole("link", { name: "+91 87678 96259" })).toHaveAttribute("href", "tel:+918767896259");
  await expect(footer.getByRole("link", { name: "parthchaudhari974@gmail.com" })).toHaveAttribute("href", "mailto:parthchaudhari974@gmail.com");
  await expect(page.locator(".footer-copyright")).toContainText(String(new Date().getFullYear()));
  const aboutLink = footer.getByRole("link", { name: "About Ordyn" });
  await aboutLink.focus();
  await expect(aboutLink).toBeFocused();
  await expect(aboutLink).toHaveCSS("outline-style", "solid");
  expect(await aboutLink.evaluate(el => getComputedStyle(el, "::after").transitionDuration)).toBe("0s");
  await page.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
  await expect(footer.getByRole("button", { name: /Pause motion|Pause animation/ })).toHaveCount(0);
  const screenshotFooter = async (name: string) => {
    const top = await footer.evaluate(el => el.getBoundingClientRect().top + scrollY);
    await page.evaluate(y => scrollTo(0, y), top);
    await page.screenshot({ path: testInfo.outputPath(name) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  };
  await screenshotFooter("footer-light.png");
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
  await expect(page.locator("html")).toHaveClass(/dark/);
  await screenshotFooter("footer-dark.png");
  await page.setViewportSize({ width: 768, height: 1024 });
  await screenshotFooter("footer-tablet.png");
  await page.setViewportSize({ width: 320, height: 1000 });
  await screenshotFooter("footer-mobile.png");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  for (const [path, heading] of [
    ["/about", "About Ordyn"], ["/contact", "Contact Ordyn"],
    ["/security", "Security at Ordyn"], ["/privacy", "Privacy policy"],
    ["/terms", "Terms of service"],
  ]) {
    expect((await page.goto(path))?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(page.locator(".footer-directory")).toBeVisible();
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", new RegExp(heading, "i"));
    if (path === "/privacy" || path === "/terms") {
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      await expect(page.getByRole("heading", { name: "Outstanding review" })).toBeVisible();
    }
    await page.screenshot({ path: testInfo.outputPath(path.slice(1) + ".png"), fullPage: true });
    await page.setViewportSize({ width: 320, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await page.goto("/");
  const destinations = await page.locator(".footer-directory a[href^='/']").evaluateAll(links => links.map(link => link.getAttribute("href")!));
  for (const href of new Set(destinations)) {
    expect((await page.goto(href))?.status() ?? 200).toBe(200);
    if (href.includes("#")) await expect(page.locator("#" + href.split("#")[1])).toBeAttached();
  }
});

test("public navigation, regional catalog and mobile trial entry", async ({ page }) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/");
  const mobileNav = page.getByRole("button", { name: "Navigation" });
  await mobileNav.focus();
  await page.keyboard.press("Enter");
  const pricing = page.getByRole("menuitem", { name: "Pricing" });
  await pricing.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/pricing$/);
  const region = page.getByLabel("Billing region");
  const cards = page.locator("#pricing article");
  await expect(cards).toHaveCount(3);
  for (const [index, value, seats, projects, storage, ai] of [[0, "19", 3, 10, 10, 50], [1, "49", 10, 50, 50, 250], [2, "99", 25, 200, 200, 1000]] as const) {
    const card = cards.nth(index);
    await expect(card.locator("p b")).toHaveText("$" + value);
    await expect(card.getByText(seats + " agency members")).toBeVisible();
    await expect(card.getByText(projects + " active projects")).toBeVisible();
    await expect(card.getByText(storage + " GB file storage")).toBeVisible();
    await expect(card.getByText(ai.toLocaleString("en-US") + " AI analyses/month if enabled")).toBeVisible();
  }
  await region.focus();
  await page.keyboard.press("End");
  await expect(region).toHaveValue("IN");
  for (const [index, amount] of ["999", "2,499", "4,999"].entries()) {
    await expect(cards.nth(index).locator("p b")).toHaveText("₹" + amount);
  }
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.setViewportSize({ width: 320, height: 800 });
  const trial = cards.first().getByRole("link", { name: "Start free trial" });
  await trial.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/signup\?plan=Starter&region=IN$/);
  await expect(page.getByText(/Plan of interest.*Starter/)).toBeVisible();
  await expect(page.getByText(/14-day Growth trial.*No card required/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  for (const path of ["/features", "/solutions", ...["web","software","marketing","branding","consulting","video"].map(segment => "/solutions/" + segment)]) {
    expect((await page.goto(path))?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/Planned MVP workflows/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
});
