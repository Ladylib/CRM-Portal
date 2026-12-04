import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { signInPartner, signInStaff } from "./helpers";

async function createClient(page: Page, surname: string) {
  await page.goto("/clients/new");
  await page.getByLabel("First name").fill("Ivy");
  await page.getByLabel("Last name").fill(surname);
  await page.getByRole("button", { name: "Create client" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Ivy ${surname}` })).toBeVisible();
}

/**
 * Drags a board card one column to the right using only the keyboard, pacing each key on the
 * screen-reader announcements (what a keyboard user hears), so columns are measured before moving.
 */
async function keyboardMoveRight(page: Page, handleName: RegExp, from: string, to: string) {
  const handle = page.getByRole("button", { name: handleName });
  await handle.focus();
  await page.keyboard.press("Space");
  // Picked up, and the columns are measured once it reports the column it's over.
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("status").filter({ hasText: `SA100 2025/26 is over ${from}.` })).toBeAttached();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("status").filter({ hasText: `SA100 2025/26 is over ${to}.` })).toBeAttached();
  await page.keyboard.press("Space");
}

test("job lifecycle: create, move on the board by keyboard, sign off, review by someone else, file, close", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const surname = `Job${randomUUID().slice(0, 6)}`;
  const client = `Ivy ${surname}`;

  await signInPartner(page);
  await createClient(page, surname);

  // Create the job from the client page (SA100 is the only form for individuals, so it's preselected)
  await page.getByRole("link", { name: "New job" }).click();
  await page.getByLabel("Year").fill("2026");
  await expect(page.getByText("Leave blank to use 6 Apr 2025 – 5 Apr 2026.")).toBeVisible();
  await page.getByLabel("Reviewer").selectOption({ label: "Rachel Reviewer" });
  await page.getByRole("button", { name: "Create job" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "SA100 2025/26" })).toBeVisible();
  const jobUrl = page.url();
  const deadlines = page.getByRole("region", { name: "Deadlines" });
  await expect(deadlines.getByRole("row", { name: /Online return due/ })).toContainText("31 Jan 2027");
  await expect(deadlines.getByRole("row", { name: /First payment on account/ })).toContainText("Overdue");

  // Board: keyboard drag from Awaiting documents → In preparation (no confirmation needed)
  await page.goto(`/jobs?q=${surname}`);
  const handle = new RegExp(`^Move SA100 2025/26 for ${client}`);
  await expect(page.getByRole("region", { name: /^Awaiting documents/ })).toContainText(client);
  await expect(page.locator("[data-hydrated]")).toBeAttached(); // drag handlers are live
  await keyboardMoveRight(page, handle, "Awaiting documents", "In preparation");
  await expect(page.getByRole("region", { name: /^In preparation/ })).toContainText(client);
  // The card moves optimistically; wait for the server to confirm before going on.
  await expect(page.getByText("SA100 2025/26 moved to In preparation.")).toBeAttached();

  // In preparation → In review is the preparer sign-off: the board asks first
  await keyboardMoveRight(page, handle, "In preparation", "In review");
  const dialog = page.getByRole("dialog", { name: "Move SA100 2025/26 to In review?" });
  await expect(dialog).toContainText("signs the job off as prepared by you");
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("region", { name: /^In review/ })).toContainText(client);
  await expect(page.getByText("SA100 2025/26 moved to In review.")).toBeAttached();

  // The preparer can't approve their own work
  await page.goto(jobUrl);
  await expect(page.getByText("You prepared this return, so someone else must review it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve review" })).toHaveCount(0);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  // A different reviewer approves, files and closes
  await signInStaff(page, "reviewer@demo.test");
  await page.goto(jobUrl);
  await page.getByRole("button", { name: "Approve review" }).click();
  await expect(page.getByRole("heading", { name: "Next step: Filed" })).toBeVisible();
  await page.getByLabel("Filing reference (optional)").fill("IRMARK-E2E");
  await page.getByRole("button", { name: "Mark as filed" }).click();
  await expect(page.getByRole("heading", { name: "Next step: Closed" })).toBeVisible();
  await expect(page.getByText(/Ref IRMARK-E2E/)).toBeVisible();
  await expect(deadlines.getByRole("row", { name: /Online return due/ })).toContainText("Completed");
  await expect(page.getByRole("region", { name: "Details" })).toContainText("Signed off by Pat Partner");
  await expect(page.getByRole("region", { name: "Details" })).toContainText("Approved by Rachel Reviewer");

  await page.getByRole("button", { name: "Close job" }).click();
  await expect(page.getByRole("navigation", { name: "Job progress" }).locator('[aria-current="step"]')).toHaveText(
    "Closed",
  );
  await expect(page.getByRole("region", { name: "History" })).toContainText("Ready to sign → Filed by Rachel Reviewer");
});

test("deadlines calendar and dashboard show overdue work", async ({ page }) => {
  test.setTimeout(120_000);
  await signInStaff(page, "reviewer@demo.test");
  // Seeded: Jane Smith's 2024/25 return (prepared by Priya) was due 31 Jan 2026 and is still open.
  // (The test DB also holds other suites' data, so assert on specific rows, not top-N lists.)
  await expect(page.getByRole("region", { name: /^Overdue \(\d+\)/ })).toBeVisible();
  const priya = page.getByRole("region", { name: "Workload" }).getByRole("row", { name: /Priya Preparer/ });
  await expect(priya.getByRole("cell").last()).not.toHaveText("0");

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Deadlines" }).click();
  await page.getByLabel("Show").selectOption("overdue");
  await page.getByLabel("Assigned to").selectOption({ label: "Priya Preparer" });
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("row", { name: /Jane Smith/ }).first()).toContainText("Overdue by");

  await page.getByRole("link", { name: "Month" }).click();
  await page.goto("/deadlines?view=month&month=2026-01");
  await expect(page.getByRole("heading", { name: "January 2026" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Deadlines in January 2026" })).toContainText(
    "Jane Smith: Online return due",
  );
});
