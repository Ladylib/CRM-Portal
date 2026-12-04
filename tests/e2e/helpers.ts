import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { generateSync } from "otplib";

export const PASSWORD = process.env.SEED_PASSWORD!;
const TOTP_SECRET = process.env.E2E_TOTP_SECRET!;
const STEP_FILE = join(tmpdir(), "crm-e2e-last-totp-step");

export async function submitPassword(page: Page, path: string, email: string) {
  await page.goto(path);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/**
 * A TOTP code that hasn't been used yet. The server rejects a code from a 30s step it has already
 * accepted (replay protection), so a second sign-in in the same step waits for the next one.
 */
export async function freshTotp(): Promise<string> {
  let last = 0;
  try {
    last = Number(readFileSync(STEP_FILE, "utf8")) || 0;
  } catch {
    /* first use */
  }
  let step = Math.floor(Date.now() / 30_000);
  if (step <= last) {
    await new Promise((r) => setTimeout(r, (last + 1) * 30_000 - Date.now() + 250));
    step = Math.floor(Date.now() / 30_000);
  }
  writeFileSync(STEP_FILE, String(step));
  return generateSync({ secret: TOTP_SECRET });
}

/** Signs in an MFA-enrolled demo staff user (partner@ or reviewer@demo.test). */
export async function signInStaff(page: Page, email: string) {
  await submitPassword(page, "/login", email);
  const code = page.getByLabel("Authentication code");
  await expect(code).toBeFocused();
  await code.fill(await freshTotp());
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

export const signInPartner = (page: Page) => signInStaff(page, "partner@demo.test");
