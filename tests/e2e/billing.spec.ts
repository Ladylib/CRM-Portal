import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { signInPartner, submitPassword } from "./helpers";

async function signOut(page: Page, to: RegExp) {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(to);
}

test("billing: draft, send, client pays online, report — other clients get 404", async ({ page }) => {
  test.setTimeout(300_000);
  page.on("dialog", (d) => void d.accept());
  const surname = `Billing${randomUUID().slice(0, 6)}`;
  const client = `Ada ${surname}`;

  // ── Staff: client with portal access, job with a fixed fee, invoice ──
  await signInPartner(page);
  await page.goto("/clients/new");
  await page.getByLabel("First name").fill("Ada");
  await page.getByLabel("Last name").fill(surname);
  await page.getByRole("button", { name: "Create client" }).click();
  await expect(page.getByRole("heading", { level: 1, name: client })).toBeVisible();

  const access = page.getByRole("region", { name: "Portal access" });
  await access.getByText("Invite someone").click();
  await access.getByLabel("Name").fill("John Smith");
  await access.getByLabel("Email").fill("client.smith@demo.test");
  await access.getByRole("button", { name: "Send invitation" }).click();
  await expect(access.getByRole("status")).toHaveText("John Smith can now see this client.");

  await page.getByRole("link", { name: "New job" }).click();
  await page.getByLabel("Year").fill("2026");
  await page.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "SA100 2025/26" })).toBeVisible();

  const billing = page.getByRole("region", { name: "Billing" });
  await billing.getByText("Change billing").click();
  await billing.getByLabel("Fixed fee (excl. tax)").fill("600");
  await billing.getByRole("button", { name: "Save billing" }).click();
  await expect(billing.getByText("Billing settings saved.")).toBeVisible();
  await expect(billing).toContainText("Fixed fee of £600.00");

  await billing.getByRole("button", { name: "Create invoice" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Draft invoice" })).toBeVisible();
  const invoiceId = page.url().split("/").pop()!;

  // Add an hourly line; totals update live and are recomputed on save.
  const draft = page.getByRole("region", { name: "Draft" });
  await expect(draft.getByLabel("Line 1 description")).toHaveValue("Fixed fee: SA100 2025/26");
  await draft.getByRole("button", { name: "Add line" }).click();
  await draft.getByLabel("Line 2 type").selectOption({ label: "Hourly" });
  await draft.getByLabel("Line 2 description").fill("Extra advice on property income");
  await draft.getByLabel("Line 2 hours").fill("1.5");
  await draft.getByLabel("Line 2 rate").fill("80");
  await expect(draft.getByLabel("Line 2 amount")).toHaveText("£120.00");
  await expect(draft).toContainText("£864.00");
  await draft.getByRole("button", { name: "Save draft" }).click();
  await expect(draft.getByText("Draft saved.")).toBeVisible();

  await page.getByRole("button", { name: "Send to client" }).click();
  const sent = page.getByRole("status").filter({ hasText: /^Sent as INV-\d{4}-\d{4,}\./ });
  await expect(sent).toBeVisible();
  const number = /INV-\d{4}-\d{4,}/.exec((await sent.textContent())!)![0];
  await expect(page.getByRole("heading", { level: 1, name: `Invoice ${number}` })).toBeVisible();
  await expect(page.getByRole("region", { name: "Record a payment" })).toBeVisible();

  const pdf = await page.request.get(`/api/invoices/${invoiceId}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect(pdf.headers()["content-disposition"]).toContain(`${number}.pdf`);
  await signOut(page, /\/login$/);

  // ── Client: to-do, invoice, stub checkout (cancel, then pay) ──
  await submitPassword(page, "/portal/login", "client.smith@demo.test");
  await expect(page).toHaveURL(/\/portal$/);
  const todo = page.getByRole("region", { name: /^To do/ });
  await expect(todo).toContainText(`Pay invoice ${number}`);
  await todo.getByRole("link", { name: `View and pay invoice ${number}` }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Invoice ${number}` })).toBeVisible();
  await expect(page.getByRole("region", { name: "Details" })).toContainText("Extra advice on property income");

  await page.getByRole("button", { name: "Pay £864.00" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Test checkout" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel payment" }).click();
  await expect(page.getByText("The payment was cancelled. Nothing was charged.")).toBeVisible();

  await page.getByRole("button", { name: "Pay £864.00" }).click();
  await page.getByRole("button", { name: "Confirm test payment of £864.00" }).click();
  await expect(page.getByText("Thank you. Your payment was received and this invoice is paid.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Pay / })).toHaveCount(0);
  await page.getByRole("link", { name: "Invoices", exact: true }).click();
  const row = page.getByRole("row", { name: new RegExp(number) });
  await expect(row).toContainText("Paid");
  await signOut(page, /\/portal\/login$/);

  // ── Another client's portal user: the invoice and its PDF are 404s ──
  await submitPassword(page, "/portal/login", "client.jones@demo.test");
  await expect(page).toHaveURL(/\/portal$/);
  const res = await page.goto(`/portal/invoices/${invoiceId}`);
  expect(res?.status()).toBe(404);
  expect((await page.request.get(`/api/invoices/${invoiceId}/pdf`)).status()).toBe(404);
  await page.goto("/portal/invoices");
  await expect(page.getByRole("main")).not.toContainText(number);
  await signOut(page, /\/portal\/login$/);

  // ── Staff: paid, and in the revenue report ──
  await signInPartner(page);
  await page.goto(`/billing/invoices/${invoiceId}`);
  await expect(page.getByRole("main")).toContainText("Paid");
  await expect(page.getByRole("main")).toContainText("Online (test)");
  await page.goto("/billing");
  await page.getByRole("link", { name: "Revenue by client" }).click();
  const reportRow = page.getByRole("row", { name: new RegExp(client) });
  await expect(reportRow).toContainText("£864.00");
  await expect(reportRow.getByRole("cell").nth(3)).toHaveText("£864.00"); // paid
  await expect(reportRow.getByRole("cell").nth(4)).toHaveText("£0.00"); // outstanding
});
