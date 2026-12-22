import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: /Try demo/ }).click();
  await expect(page.getByRole("button", { name: "Hide amounts" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
});

test("the rail, drawer and compact view share the same content guide", async ({ page }) => {
  const rail = page.getByRole("navigation", { name: "Main" });
  for (const width of [390, 768, 930, 931, 1100, 1101, 1440, 3440]) {
    await page.setViewportSize({ width, height: 900 });
    const main = page.locator("main");
    const guide = page.locator(".meridian-surface");
    if (width <= 930) {
      await expect(rail).toBeHidden();
      await page.getByRole("button", { name: "Open navigation" }).click();
      await expect(rail).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(rail).toBeHidden();
    } else {
      await expect(rail).toBeVisible();
      await expect(page.locator("aside").filter({ has: rail })).toHaveCSS("width", width <= 1100 ? "193px" : "226px");
      await page.getByRole("button", { name: "Collapse navigation" }).click();
      await expect(rail).toBeHidden();
      await expect(page.getByRole("button", { name: "Expand navigation" })).toBeFocused();
      await page.getByRole("button", { name: "Expand navigation" }).click();
    }
    const body = await main.boundingBox();
    const surface = await guide.boundingBox();
    expect(surface!.width).toBeLessThanOrEqual(1660);
    expect(Math.abs((surface!.x + surface!.width / 2) - (body!.x + body!.width / 2))).toBeLessThan(12);
    await expect.poll(() => main.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test("amount privacy survives command navigation and switching themes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Hide amounts" }).click();
  await expect(page.getByRole("button", { name: "Show amounts" })).toBeVisible();
  await page.keyboard.press("Control+k");
  const commands = page.getByRole("dialog", { name: "Search Meridian" });
  await commands.getByRole("button", { name: /Go to Transactions/ }).click();
  await expect(page).toHaveURL(/\/transactions/);
  await expect(page.getByRole("button", { name: "Show amounts" })).toBeVisible();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Toggle theme" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByRole("button", { name: "Show amounts" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/\$[\d,]+\.\d{2}/);
  await page.getByRole("button", { name: "Show amounts" }).click();
  await expect(page.locator("main")).toContainText(/\$[\d,]+\.\d{2}/);
});

test("pin a month and compare it without the controls moving on blur", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const month = page.getByRole("button", { name: /^Pin [0-9]{4}-/ }).first();
  await month.click();
  await expect(month).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Compare months" }).click();
  const comparison = page.getByRole("region", { name: "Cash-flow comparison" });
  await comparison.getByRole("combobox").selectOption({ index: 1 });
  await expect(comparison.getByText(/category changes/i).last()).toBeVisible();
  await page.getByRole("button", { name: "Clear comparison" }).click();
  await expect(comparison).toHaveCount(0);
});
