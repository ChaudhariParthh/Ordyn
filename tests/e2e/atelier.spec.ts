import { expect, test } from "@playwright/test";

test("Atelier cord threshold, cancellation, keyboard and persistence", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value: function (kind: string, ...options: unknown[]) {
        if (kind.startsWith("webgl")) return null;
        return Reflect.apply(get, this, [kind, ...options]);
      },
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const slot = page.locator(".atelier-cord-slot");
  const cord = page.locator(".theme-toggle");
  const html = page.locator("html");
  await expect(cord).toHaveAccessibleName("Switch to dark mode");
  async function pull(dx: number, dy: number, cancel = false) {
    const box = (await cord.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const original = await slot
      .locator(".atelier-rope")
      .first()
      .getAttribute("d");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await expect(slot).toHaveAttribute("data-grabbing", "true");
    await expect(slot).toHaveAttribute("data-armed", String(dy >= 36));
    expect(
      await slot.locator(".atelier-rope").first().getAttribute("d"),
    ).not.toBe(original);
    if (cancel)
      await cord.evaluate((el) =>
        el.dispatchEvent(
          new PointerEvent("pointercancel", {
            pointerId: 1,
            isPrimary: true,
            pointerType: "mouse",
            bubbles: true,
          }),
        ),
      );
    await page.mouse.up();
    await expect(slot).toHaveAttribute("data-grabbing", "false");
    await expect
      .poll(() => cord.evaluate((el) => el.style.transform))
      .toBe("translate3d(0px, 0px, 0px)");
  }
  await pull(0, 18);
  await expect(html).toHaveClass(/light/);
  await pull(-20, 54);
  await expect(html).toHaveClass(/dark/);
  await expect(cord).toHaveAccessibleName("Switch to light mode");
  await pull(-16, 55, true);
  await expect(html).toHaveClass(/dark/);
  await cord.click();
  await expect(html).toHaveClass(/light/);
  await cord.focus();
  await page.keyboard.press("Space");
  await expect(html).toHaveClass(/dark/);
  await page.keyboard.press("Enter");
  await expect(html).toHaveClass(/light/);
  await page.reload();
  await expect(html).toHaveClass(/light/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await pull(0, 42);
  await expect(html).toHaveClass(/dark/);
  await expect(html).not.toHaveAttribute("data-atelier-lighting", "true");
  await page.goto("/login");
  await expect(cord).toHaveCount(0);
  await expect(html).toHaveClass(/dark/);
});

test("Atelier mobile touch alternative retains theme without overflow", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    viewport: { width: 320, height: 800 },
    hasTouch: true,
    isMobile: true,
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    await page.goto(baseURL!);
    const cord = page.getByRole("button", { name: "Switch to dark mode" });
    await expect(cord).toBeVisible();
    await cord.tap();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(
      page.getByRole("button", { name: "Switch to light mode" }),
    ).toBeVisible();
    const target = (await page.locator(".theme-toggle").boundingBox())!;
    const x = target.x + target.width / 2;
    const y = target.y + target.height / 2;
    const touch = await context.newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - 10, y: y + 46 }] });
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.locator("html")).toHaveClass(/light/);
    await touch.detach();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  } finally {
    await context.close();
  }
});
