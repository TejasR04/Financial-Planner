import { expect, test } from "@playwright/test";

test("an existing user can sign in, and invalid credentials remain actionable", async ({
  page,
  request,
}) => {
  const email = `e2e-${Date.now()}@example.com`;
  const password = "correct-horse-battery-staple";

  const seeded = await request.post("http://127.0.0.1:8010/api/v1/auth/register", {
    data: { email, password, full_name: "E2E Test User" },
  });
  expect(seeded.status()).toBe(201);

  await page.goto("/login");
  await expect(page.getByLabel("Email")).toHaveAttribute("autocomplete", "username");
  await expect(page.getByLabel("Password")).toHaveAttribute("autocomplete", "current-password");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid email or password");
  await expect(page.getByRole("alert")).toBeFocused();

  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto("/onboarding");
  await expect(page.getByLabel("Full name")).toHaveValue("E2E Test User");
  await page.reload();
  await expect(page.getByLabel("Full name")).toHaveValue("E2E Test User");
  await page.getByLabel("Date of birth").fill("1990-01-15");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page).toHaveURL(/\/$/);
});


test("demo entry and unauthenticated onboarding use the existing redirects", async ({ page }) => {
  await page.goto("/onboarding");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("button", { name: /Try demo/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("status").filter({ hasText: "Demo mode" })).toBeVisible();
  await page.goto("/register");
  await expect(page.getByRole("heading", { name: "Registration is closed" })).toBeVisible();
});
