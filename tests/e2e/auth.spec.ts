import "dotenv/config";
import { expect, test, type Page } from "@playwright/test";
import { generateSync } from "otplib";

const PASSWORD = process.env.SEED_PASSWORD!;
const TOTP_SECRET = process.env.E2E_TOTP_SECRET!;

async function signIn(page: Page, path: string, email: string) {
  await page.goto(path);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("unauthenticated visitors are sent to the right login page", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/portal");
  await expect(page).toHaveURL(/\/portal\/login$/);
});

test("wrong password shows a generic error", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("preparer@demo.test");
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  // (Next.js also renders an empty role="alert" route announcer, so match by text.)
  await expect(page.getByRole("alert").filter({ hasText: "Email or password is incorrect" })).toBeVisible();
});

test("staff sign in with password + TOTP and reach the dashboard", async ({ page }) => {
  await signIn(page, "/login", "partner@demo.test");
  const code = page.getByLabel("Authentication code");
  await expect(code).toBeFocused();
  await code.fill(generateSync({ secret: TOTP_SECRET }));
  await page.getByRole("button", { name: "Verify" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

  await page.getByRole("link", { name: "Users" }).click();
  await expect(page.getByRole("heading", { name: "Staff users" })).toBeVisible();

  // Staff are kept out of the client portal
  await page.goto("/portal");
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("staff without MFA are forced to enrol before anything else", async ({ page }) => {
  await signIn(page, "/login", "preparer@demo.test");
  await expect(page).toHaveURL(/\/mfa\/setup$/);
  await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/mfa\/setup$/);
});

test("clients see only their own accounts and cannot reach staff pages", async ({ page }) => {
  await signIn(page, "/portal/login", "client.smith@demo.test");
  await expect(page).toHaveURL(/\/portal$/);

  const accounts = page.getByRole("region", { name: "Your accounts" });
  await expect(accounts).toContainText("John Smith");
  await expect(accounts).toContainText("Smith Trading Ltd");
  await expect(page.getByText("Jones Family Trust")).toHaveCount(0);

  for (const path of ["/dashboard", "/settings/users"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/portal$/);
  }
});
