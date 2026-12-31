import { test, expect } from "@playwright/test";

test("studio motion, controls and WebGL lifecycle", async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const canvas = page.locator(".hero-metal");
  await expect(
    page.locator(".stage .illustrative, .studio .pause-motion"),
  ).toHaveCount(0);
  await expect(page.locator(".policies .demo-disclosure")).toBeVisible();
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
  await expect(page.locator(".audience-marquee")).toHaveAttribute(
    "data-running",
    "true",
  );
  await expect(
    page.locator(".audience-words:not([aria-hidden=true]) li"),
  ).toHaveCount(6);
  await expect(
    page.locator(".audience-words[aria-hidden=true] li"),
  ).toHaveCount(6);
  const marquee = page.locator(".audience-track");
  const baseSpeed = await marquee.evaluate((el) => {
    const animation = el.getAnimations()[0];
    return (
      el.firstElementChild!.getBoundingClientRect().width /
      (Number(animation.effect!.getTiming().duration) / 1000)
    );
  });
  expect(baseSpeed).toBeCloseTo(40, 1);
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
      await expect(page.locator(".hero-demo")).toHaveCSS(
        "animation-name",
        "none",
      );
      await page.getByRole("button", { name: "Pause motion" }).click();
      await page.getByRole("button", { name: "Play motion" }).click();
      await page.locator(".intro").scrollIntoViewIfNeeded();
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
  await expect(page.locator(".studio")).toHaveAttribute("data-paused", "true");
  await expect(page.locator(".audience-marquee")).toHaveAttribute(
    "data-running",
    "false",
  );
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
  await expect(page.locator(".audience-motion")).toHaveCount(0);
  await expect(page.locator(".audience-words[aria-hidden=true]")).toBeHidden();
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
  await expect.poll(() => page.locator(".hero-demo .model").evaluate(model => {
    const preview = model.querySelector<HTMLElement>(".miniature")!;
    const scale = new DOMMatrix(getComputedStyle(preview).transform).a;
    return Math.abs(preview.offsetWidth * scale - model.clientWidth);
  })).toBeLessThan(3);
  await expect(page.locator(".hero-metal")).toBeHidden();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".audience-words[aria-hidden=true]")).toBeHidden();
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
      await page.getByRole("button", { name: "Switch to dark mode" }).click();
      await page.screenshot({
        fullPage: true,
        path: info.outputPath("landing-dark.png"),
      });
      await page.getByRole("button", { name: "Switch to light mode" }).click();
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

test("wordmark loop, contextual speed and accessible pause", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value: function (kind: string, ...options: unknown[]) {
        if (kind.startsWith("webgl")) return null;
        return Reflect.apply(get, this, [kind, ...options]);
      },
    });
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/");
  const region = page.locator(".audience-marquee");
  const track = region.locator(".audience-track");
  await page.evaluate(() => document.fonts.ready);
  await expect(region).toHaveAttribute("data-running", "true");
  await expect.poll(() => track.evaluate((el) => {
      const first = el.children[0].getBoundingClientRect();
      const second = el.children[1].getBoundingClientRect();
      return (
        Math.abs(first.right - second.left) < 0.25 &&
        Math.abs(second.width - first.width) < 0.25
      );
    })).toBe(true);
  await page.evaluate(async () => {
    for (let i = 1; i <= 4; i++) {
      window.scrollTo(0, i * 35);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  });
  await expect
    .poll(() => track.evaluate((el) => el.getAnimations()[0].playbackRate))
    .toBeGreaterThan(1.01);
  await expect
    .poll(() => track.evaluate((el) => el.getAnimations()[0].playbackRate))
    .toBe(1);
  await expect(region.getByRole("button")).toHaveCount(0);
  for (const theme of ["light", "dark"]) {
    const current = await page.locator("html").getAttribute("class");
    if (!current?.includes(theme)) {
      await page.getByRole("button", { name: "Switch to " + theme + " mode" }).click();
    }
    await page.locator(".intro").scrollIntoViewIfNeeded();
    await expect(region).toHaveAttribute("data-running", "true");
    const animationTime = () => track.evaluate(el => Number(el.getAnimations()[0].currentTime));
    for (let cycle = 0; cycle < 3; cycle++) {
      const before = await animationTime();
      await region.hover();
      await page.waitForTimeout(120);
      await expect(region).toHaveAttribute("data-running", "true");
      expect(await animationTime()).toBeGreaterThan(before);
      await page.mouse.move(5, 5);
      await expect(region).toHaveAttribute("data-running", "true");
    }
  }
  await page.getByRole("button", { name: "Pause motion" }).click();
  await expect(region).toHaveAttribute("data-running", "false");
  await page.getByRole("button", { name: "Play motion" }).click();
  await page.locator(".policies").scrollIntoViewIfNeeded();
  await expect(region).toHaveAttribute("data-running", "false");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(
    region.locator(".audience-words[aria-hidden=true]"),
  ).toBeHidden();
  await expect(region.locator(".audience-motion")).toHaveCount(0);
});
