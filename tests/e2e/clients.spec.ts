import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { signInPartner } from "./helpers";

test("partner creates a client, finds it by name and tax ID, reveals the UTR and adds a note", async ({ page }) => {
  test.setTimeout(120_000);
  const surname = `E2e${randomUUID().slice(0, 6)}`;
  const utr = String(Math.floor(1e9 + Math.random() * 9e9));

  await signInPartner(page);
  await page.getByRole("link", { name: "Clients" }).click();
  await expect(page.getByRole("heading", { name: "Clients" })).toBeVisible();

  // Create
  await page.getByRole("link", { name: "New client" }).click();
  await page.getByLabel("First name").fill("Grace");
  await page.getByLabel("Last name").fill(surname);
  await page.getByLabel("UTR").fill(utr);
  await page.getByLabel("Email").fill(`grace.${surname.toLowerCase()}@example.test`);
  await page.getByRole("button", { name: "Create client" }).click();

  await expect(page).toHaveURL(/\/clients\/c[a-z0-9]+$/);
  const clientUrl = page.url();
  await expect(page.getByRole("heading", { level: 1, name: `Grace ${surname}` })).toBeVisible();
  // Tax ID is masked, and the ID in the URL is a cuid, not the UTR
  expect(clientUrl).not.toContain(utr);
  await expect(page.getByText(utr)).toHaveCount(0);
  await expect(page.getByLabel(`ending ${utr.slice(-4)}`)).toBeVisible();

  // Reveal (audited server-side)
  await page.getByRole("button", { name: "Reveal" }).click();
  await expect(page.getByText(utr, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Hide" }).click();
  await expect(page.getByText(utr, { exact: true })).toHaveCount(0);

  // Note
  await page.getByLabel("New note").fill("Called about the 2025-26 return.");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByRole("article", { name: /^Note by / })).toContainText("Called about the 2025-26 return.");
  await expect(page.getByLabel("New note")).toHaveValue("");
  await expect(page.getByRole("region", { name: "Activity" })).toContainText(/note/i);

  // Search by name (case-insensitive)
  await page.goto("/clients");
  await page
    .getByRole("searchbox", { name: "Search" })
    .or(page.getByLabel("Search"))
    .first()
    .fill(surname.toLowerCase());
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("link", { name: `Grace ${surname}` })).toBeVisible();

  // Exact tax-ID lookup is a POST: the UTR never appears in the URL
  await page.goto("/clients");
  await page.getByLabel("Find by tax ID").fill(`${utr.slice(0, 5)} ${utr.slice(5)}`);
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page).toHaveURL(clientUrl);
  expect(page.url()).not.toContain(utr);
});
