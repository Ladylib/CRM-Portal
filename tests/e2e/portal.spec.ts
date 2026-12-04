import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { signInPartner, signInStaff, submitPassword } from "./helpers";

const pdf = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from(`%PDF-1.7\n% ${name}\n%%EOF\n`),
});

async function signOut(page: Page, to: RegExp) {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(to);
}

test("client portal: request, upload, message, sign, review — and other clients are shut out", async ({ page }) => {
  test.setTimeout(300_000);
  const surname = `Portal${randomUUID().slice(0, 6)}`;
  const client = `Ivy ${surname}`;

  // ── Staff: client, job, portal access, checklist, document to sign, message ──
  await signInPartner(page);
  await page.goto("/clients/new");
  await page.getByLabel("First name").fill("Ivy");
  await page.getByLabel("Last name").fill(surname);
  await page.getByRole("button", { name: "Create client" }).click();
  await expect(page.getByRole("heading", { level: 1, name: client })).toBeVisible();
  const clientUrl = page.url();

  const access = page.getByRole("region", { name: "Portal access" });
  await access.getByText("Invite someone").click();
  await access.getByLabel("Name").fill("John Smith");
  await access.getByLabel("Email").fill("client.smith@demo.test");
  await access.getByRole("button", { name: "Send invitation" }).click();
  await expect(access.getByRole("status")).toHaveText("John Smith can now see this client.");
  await expect(access).toContainText("client.smith@demo.test");

  await page.getByRole("link", { name: "New job" }).click();
  await page.getByLabel("Year").fill("2026");
  await page.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "SA100 2025/26" })).toBeVisible();
  const jobUrl = page.url();
  const jobId = jobUrl.split("/").pop()!;

  const requests = page.getByRole("region", { name: "Document requests" });
  await requests.getByText("Request documents from the client").click();
  await requests.getByLabel("Document", { exact: true }).fill("P60 for 2025/26");
  await requests.getByLabel("Category").selectOption({ label: "Employment income (P60, P45, P11D)" });
  await requests.getByRole("button", { name: "Send request" }).click();
  await expect(requests.getByText("Request sent to the client.")).toBeVisible();
  await expect(requests.getByRole("article")).toContainText("P60 for 2025/26");

  const documents = page.getByRole("region", { name: "Documents", exact: true });
  await documents.getByLabel("Category").selectOption({ label: "Signed returns and engagement letters" });
  await documents.getByLabel("Add a document").setInputFiles(pdf("SA100 for approval.pdf"));
  await documents.getByLabel("Share with the client").check();
  await documents.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(documents.getByText("Uploaded SA100 for approval.pdf.")).toBeVisible();
  await expect(documents.getByRole("link", { name: "SA100 for approval.pdf" })).toBeVisible();

  const signatures = page.getByRole("region", { name: "Signatures" });
  await signatures.getByText("Request a signature").click();
  await signatures.getByLabel("Document").selectOption({ label: "SA100 for approval.pdf" });
  await signatures.getByLabel("Signer").selectOption({ label: "John Smith (client.smith@demo.test)" });
  await signatures.getByRole("button", { name: "Send for signature" }).click();
  await expect(signatures.getByText("Waiting for signature")).toBeVisible();

  const messages = page.getByRole("region", { name: "Messages" });
  await messages.getByText("Message the client").click();
  await messages.getByLabel("Subject").fill("Welcome aboard");
  await messages.getByLabel("Message").fill("Please upload your P60 when you can.");
  await messages.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Welcome aboard" })).toBeVisible();
  const threadId = page.url().split("/").pop()!;
  await signOut(page, /\/login$/);

  // ── Client: to-do list, tracker, upload, download, reply, sign ──
  await submitPassword(page, "/portal/login", "client.smith@demo.test");
  await expect(page).toHaveURL(/\/portal$/);
  const todo = page.getByRole("region", { name: /^To do/ });
  await expect(todo).toContainText(`Upload P60 for 2025/26 · ${client}`);
  await expect(todo).toContainText("Sign SA100 for approval.pdf");
  await expect(page.getByRole("navigation", { name: "Portal" })).toContainText(/Messages \(\d+ unread\)/);

  await page.goto(`/portal/jobs/${jobId}`);
  await expect(
    page.getByRole("list", { name: "Progress of your return" }).locator('[aria-current="step"]'),
  ).toContainText("Collecting documents");
  const item = page.getByRole("listitem").filter({ hasText: "P60 for 2025/26" });
  await item.getByLabel("Upload P60 for 2025/26").setInputFiles(pdf("P60.pdf"));
  await item.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(item.getByText("Uploaded P60.pdf.")).toBeVisible();
  await expect(item).toContainText("Uploaded, awaiting review");

  // The download link issues an audited 60-second presigned URL; the object really is in storage.
  const href = await item.getByRole("link", { name: "P60.pdf" }).getAttribute("href");
  expect(href).toMatch(/^\/api\/files\/c[a-z0-9]+\/url$/);
  const issued = await page.request.get(href!, { maxRedirects: 0 });
  expect(issued.status()).toBe(303);
  const location = issued.headers()["location"]!;
  expect(location).toContain("X-Amz-Expires=60");
  expect(location).not.toContain("P60");
  const file = await page.request.get(location);
  expect(file.status()).toBe(200);
  expect((await file.body()).toString()).toContain("%PDF-1.7");

  await page.getByRole("link", { name: /^Welcome aboard/ }).click();
  await expect(page.getByRole("list", { name: "Messages" })).toContainText("Please upload your P60 when you can.");
  await page.getByLabel("Reply").fill("Done, it's uploaded.");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByRole("list", { name: "Messages" })).toContainText("Done, it's uploaded.");

  await page.goto(`/portal/jobs/${jobId}`);
  await page.getByRole("link", { name: "Review and sign SA100 for approval.pdf" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Review and sign" })).toBeVisible();
  await page.getByLabel("Type your full name to sign").fill("John Smith");
  await page.getByRole("button", { name: "Sign", exact: true }).click();
  await expect(page.getByText("Confirm that you agree to sign electronically.")).toBeVisible();
  await page.getByLabel(/I have read the document and agree/).check();
  await page.getByLabel("Type your full name to sign").fill("John Smith");
  await page.getByRole("button", { name: "Sign", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/portal/jobs/${jobId}$`));
  await expect(page.getByRole("region", { name: "Signatures" })).toContainText("Signed");
  await signOut(page, /\/portal\/login$/);

  // ── Another client's portal user: every URL for this job is a 404 ──
  await submitPassword(page, "/portal/login", "client.jones@demo.test");
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.getByRole("main")).not.toContainText(client);
  for (const url of [`/portal/jobs/${jobId}`, `/portal/jobs/${jobId}/messages/${threadId}`]) {
    const res = await page.goto(url);
    expect(res?.status(), url).toBe(404);
  }
  const stolen = await page.request.get(href!, { maxRedirects: 0 });
  expect(stolen.status()).toBe(404);
  await page.goto("/portal");
  await signOut(page, /\/portal\/login$/);

  // ── Staff again: the upload awaits review; accept it; the signature is recorded ──
  await signInStaff(page, "reviewer@demo.test");
  await page.goto(jobUrl);
  const reviewItem = page.getByRole("region", { name: "Document requests" }).getByRole("listitem").filter({
    hasText: "P60 for 2025/26",
  });
  await expect(reviewItem).toContainText("Uploaded, awaiting review");
  await reviewItem.getByLabel("Review P60 for 2025/26").selectOption("ACCEPTED");
  await reviewItem.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("region", { name: "Document requests" }).getByRole("article")).toContainText("Complete");
  await expect(page.getByRole("region", { name: "Signatures" })).toContainText("Signed");
  await expect(
    page.getByRole("region", { name: "Messages" }).getByRole("link", { name: /Welcome aboard/ }),
  ).toContainText("unread");

  // The client's documents appear in the client's library, by year and category.
  await page.goto(clientUrl);
  const library = page.getByRole("region", { name: "Documents", exact: true });
  await expect(library.getByRole("heading", { name: "Tax year ending 2026" })).toBeVisible();
  await expect(library).toContainText("P60.pdf");
});
