import { test, expect } from "@playwright/test";

test("studio motion, controls and WebGL lifecycle", async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const canvas = page.locator(".hero-metal");
  await expect(page.locator(".pitch h1")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Get started" }).first(),
  ).toHaveAttribute("href", "/signup");
  await page.getByRole("button", { name: "Product", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Features" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Solutions", exact: true }).click();
  await expect(
    page.getByRole("menuitem", { name: "Web development" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(canvas).toHaveAttribute("data-quality", /full|reduced|static/, {
    timeout: 15000,
  });
  const hasRenderer = await canvas.getAttribute("data-engine");
  if (hasRenderer) {
    await expect
      .poll(() => canvas.getAttribute("data-full-fps"), { timeout: 10000 })
      .not.toBeNull();
    await page.waitForTimeout(3200);
  }
  const quality = await canvas.getAttribute("data-quality");
  console.log(
    "Studio renderer",
    await canvas.evaluate((el) => ({ ...el.dataset })),
  );
  if (hasRenderer) {
    if (quality === "static") {
      await expect(page.locator(".hero-demo")).toHaveCSS("animation-name", "none");
      await page.getByRole("button", { name: "Pause motion" }).click();
      await page.getByRole("button", { name: "Play motion" }).click();
      await expect(canvas).toHaveAttribute("data-quality", /full|reduced/);
    }
    const initial = await page.locator(".stage").getAttribute("style");
    await page.mouse.move(900, 420);
    await expect
      .poll(() => page.locator(".stage").getAttribute("style"))
      .not.toBe(initial);
    await page.screenshot({ path: test.info().outputPath("hero-motion.png") });
    await canvas.evaluate((node) =>
      node.dispatchEvent(new Event("webglcontextlost", { cancelable: true })),
    );
    await expect(canvas).toHaveAttribute("data-quality", "static");
  }
  await page.getByRole("button", { name: "Pause motion" }).click();
  await expect(page.getByRole("button", { name: "Play motion" })).toBeVisible();
  await page.getByRole("button", { name: "Play motion" }).click();
  await page.locator(".showcase").scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      page
        .locator(".portal-shot")
        .first()
        .evaluate((el) => getComputedStyle(el).opacity),
    )
    .toBe("1");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(canvas).toBeHidden();
  await expect(page.locator(".hero-demo")).toHaveCSS("animation-name", "none");
  expect(errors).toEqual([]);
});
test("studio captures, fallback, sharing and responsive navigation", async ({
  page,
}, info) => {
  test.setTimeout(85000);
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value: function (kind: string, ...options: unknown[]) {
        if (kind.startsWith("webgl")) return null;
        return Reflect.apply(get, this, [kind, ...options]);
      },
    });
  });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    "content",
    /ordyn-social.png/,
  );
  await expect(page.locator(".model").first()).toBeVisible();
  await expect(page.locator(".hero-metal")).toBeHidden();
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [1600, 1024, 768, 390, 320]) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(150);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      fullPage: true,
      path: info.outputPath("landing-" + width + ".png"),
    });
    if (width === 1600) {
      for (const [key, sel] of Object.entries({
        hero: ".intro",
        workflow: ".darkroom",
        portals: ".showcase",
        pricing: ".price-band",
      })) {
        await page
          .locator(sel)
          .screenshot({ path: info.outputPath(key + ".png") });
      }
      await page.getByLabel("Appearance").selectOption("dark");
      await page.screenshot({
        fullPage: true,
        path: info.outputPath("landing-dark.png"),
      });
      await page.getByLabel("Appearance").selectOption("light");
    }
  }
  await page.getByRole("button", { name: "Navigation" }).click();
  await page.getByRole("menuitem", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/login$/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
});
