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
  await expect(page.getByRole("button", { name: "Pause motion" })).toBeVisible();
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
