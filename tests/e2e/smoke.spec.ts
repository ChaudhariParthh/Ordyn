import { expect, test } from "@playwright/test";

test("the initialization page renders with Tailwind styles", async ({ page }) => {
  await page.goto("/preview/foundations");
  await expect(page).toHaveTitle("Ordyn");
  const heading = page.getByRole("heading", { name: "Ordyn" });
  await expect(heading).toBeVisible();
  await expect(heading).toHaveCSS("font-size", "24px");
});
