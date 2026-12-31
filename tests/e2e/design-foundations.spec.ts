import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("theme follows the system, remembers explicit choices, and updates native controls", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: "Switch to light mode" }).click();
  await expect(page.locator("html")).toHaveClass(/light/);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Switch to dark mode" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Switch to light mode" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.goto("/login");
  await expect(page.locator(".theme-toggle")).toHaveCount(0);
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.evaluate(() => localStorage.setItem("ordyn-theme", "system"));
  await page.reload();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveClass(/light/);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/dark/);
});

test("approved fonts, semantic colors, and responsive samples", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto("/preview/foundations");
  await page.evaluate(() => localStorage.setItem("ordyn-theme", "light"));
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  for (const [font, text] of [
    ['500 44px "Source Serif 4 Variable"', "Every"],
    ['italic 500 44px "Source Serif 4 Variable"', "counts."],
    ['400 16px "Geist Variable"', "Ordyn"],
  ]) {
    expect(
      await page.evaluate(
        async ({ font, text }) =>
          (await document.fonts.load(font, text)).some(
            (face) => face.status === "loaded",
          ),
        { font, text },
      ),
    ).toBe(true);
  }
  const heading = page.getByRole("heading", {
    name: "Every commitment counts.",
  });
  await expect(heading).toHaveCSS("font-family", /Source Serif 4 Variable/);
  await expect(heading.locator("em")).toHaveCSS("font-style", "italic");
  await expect(heading.locator("em")).toHaveCSS("color", "rgb(194, 65, 12)");
  for (const theme of ["light", "dark", "system"]) {
    await page.evaluate(
      (value) => localStorage.setItem("ordyn-theme", value),
      theme,
    );
    await page.reload();
    for (const [width, size] of [
      [320, 44],
      [375, 44],
      [768, 56],
      [1024, 56],
      [1440, 76],
    ]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(heading).toHaveCSS("font-size", `${size}px`);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await expect(
        page
          .getByText("₹1,20,000.00", { exact: true })
          .filter({ visible: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Review dialog" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Check example form" }),
      ).toBeVisible();
    }
  }
  await page.setViewportSize({ width: 320, height: 900 });
  await expect(page.getByRole("button", { name: "Review dialog" })).toHaveCSS(
    "min-height",
    "44px",
  );
});

test("keyboard focus, overlays, validation, disclosure, and reduced motion", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/preview/foundations");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
  const trigger = page.getByRole("button", { name: "Review dialog" });
  await trigger.focus();
  await expect(trigger).toHaveCSS("outline-width", "2px");
  await expect(trigger).toHaveCSS("transition-duration", "0s");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Review example" });
  await expect(dialog).toBeVisible();
  for (let index = 0; index < 4; index++) {
    await page.keyboard.press("Tab");
    expect(
      await dialog.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  const menu = page.getByRole("button", { name: "Example actions" });
  await menu.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await page.getByRole("button", { name: "Check example form" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "Enter feedback",
  );
  await expect(page.getByLabel("Shared feedback (required)")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await page.getByLabel("Shared feedback (required)").fill("Example");
  await page.getByRole("button", { name: "Check example form" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Sample validation passed",
  );
  const accordion = page.getByRole("button", {
    name: "How does this preview work?",
  });
  await accordion.focus();
  await page.keyboard.press("Enter");
  await expect(accordion).toHaveAttribute("aria-expanded", "true");
  const tooltip = page.getByRole("button", { name: "About the form" });
  await tooltip.focus();
  await expect(page.getByRole("tooltip")).toHaveText(
    "Illustrative form controls",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 900 });
  const navigation = page.getByRole("button", {
    name: "Open workspace navigation",
  });
  await navigation.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Workspace navigation" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(navigation).toBeFocused();
  await accordion.focus();
  await page.emulateMedia({ forcedColors: "active" });
  await expect(accordion).toHaveCSS("outline-style", "solid");
});

for (const theme of ["light", "dark"]) {
  test(`automated WCAG scan for ${theme} samples and dialog`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/preview/foundations");
    await page.evaluate(
      (value) => localStorage.setItem("ordyn-theme", value),
      theme,
    );
    await page.reload();
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(result.violations).toEqual([]);
      await page.screenshot({
        path: test.info().outputPath(`preview-${width}.png`),
        fullPage: true,
      });
    }
    await page.getByRole("button", { name: "Review dialog" }).click();
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(result.violations).toEqual([]);
  });
}
