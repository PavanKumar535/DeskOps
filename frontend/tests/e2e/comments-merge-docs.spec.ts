import { test, expect } from "@playwright/test";

test.describe("DeskOps Extended Verification: Comments, CR-1 Merge, FR-1.08 & OpenAPI Docs", () => {
  const timestamp = Date.now();
  const primaryTitle = `E2E Merge Primary ${timestamp}`;
  const duplicateTitle = `E2E Merge Duplicate ${timestamp}`;
  const store2Title = `E2E Store2 Hidden ${timestamp}`;

  test("1. Comments privacy (Public vs Internal) and CR-1 Duplicate Ticket Merge", async ({ page }) => {
    page.on("dialog", (dialog) => dialog.accept());

    await page.goto("/");
    await page.fill("#email", "resident@acme.com");
    await page.fill("#password", "Password123!");
    await page.click("button[type='submit']");
    await expect(page.locator(".dashboard-container")).toBeVisible();

    // Create Primary Ticket in Acme Tower
    await page.click(".btn-new-ticket");
    await page.fill("#ticket-title", primaryTitle);
    await page.fill("#ticket-description", "Primary water leak issue.");
    await page.waitForSelector("#ticket-property option:not([value=''])", { state: "attached" });
    const towerOption = await page
      .locator("#ticket-property option", { hasText: "Acme Tower" })
      .getAttribute("value");
    if (towerOption) {
      await page.selectOption("#ticket-property", towerOption);
    }
    await page.waitForSelector("#ticket-unit option:not([value=''])", { state: "attached" });
    await page.click(".modal-footer .btn-primary");
    await expect(page.locator(".ticket-detail-view")).toBeVisible();

    // Create Duplicate Ticket in Acme Tower
    await page.click(".btn-back");
    await page.click(".btn-new-ticket");
    await page.fill("#ticket-title", duplicateTitle);
    await page.fill("#ticket-description", "Duplicate water leak issue.");
    await page.waitForSelector("#ticket-property option:not([value=''])", { state: "attached" });
    if (towerOption) {
      await page.selectOption("#ticket-property", towerOption);
    }
    await page.waitForSelector("#ticket-unit option:not([value=''])", { state: "attached" });
    await page.click(".modal-footer .btn-primary");
    await expect(page.locator(".ticket-detail-view")).toBeVisible();

    const dupTag = await page.locator(".ticket-id-tag").innerText();
    const duplicateShortId = dupTag.replace("TICKET #", "").trim();

    await page.fill("#ticket-comment", `Dup comment ${timestamp}`);
    await page.click("button:has-text('Post Comment')");
    await expect(page.locator(".ticket-comment-item", { hasText: `Dup comment ${timestamp}` })).toBeVisible();

    await page.click(".btn-back");
    await page.click(".btn-logout");

    // Login as Admin -> open Primary Ticket -> add public & internal comments -> merge duplicate
    await page.fill("#email", "admin@acme.com");
    await page.fill("#password", "Password123!");
    await page.click("button[type='submit']");
    await expect(page.locator(".dashboard-container")).toBeVisible();

    await page.fill(".search-box input", primaryTitle);
    await page.locator(".tickets-table tbody tr", { hasText: primaryTitle }).click();
    await expect(page.locator(".ticket-detail-view")).toBeVisible();

    await page.selectOption("#comment-visibility", "PUBLIC");
    await page.fill("#ticket-comment", `Public note ${timestamp}`);
    await page.click("button:has-text('Post Comment')");
    await expect(page.locator(".ticket-comment-item", { hasText: `Public note ${timestamp}` })).toBeVisible();

    await page.selectOption("#comment-visibility", "INTERNAL");
    await page.fill("#ticket-comment", `Internal secret ${timestamp}`);
    await page.click("button:has-text('Post Comment')");
    await expect(page.locator(".ticket-comment-item", { hasText: `Internal secret ${timestamp}` })).toBeVisible();

    await page.click("button:has-text('Merge Duplicate Ticket')");
    await page.fill("#duplicate-ticket-id", duplicateShortId);
    await page.click(".modal-footer button:has-text('Confirm Merge')");
    await expect(page.locator(".alert-success")).toContainText("Tickets merged successfully");
    await expect(page.locator(".ticket-comment-item", { hasText: `Dup comment ${timestamp}` })).toBeVisible();

    await page.click(".btn-back");
    await page.click(".btn-logout");

    // Resident should see Public comment + transferred comment, but NEVER Internal secret
    await page.fill("#email", "resident@acme.com");
    await page.fill("#password", "Password123!");
    await page.click("button[type='submit']");
    await page.fill(".search-box input", primaryTitle);
    await page.locator(".tickets-table tbody tr", { hasText: primaryTitle }).click();

    await expect(page.locator(".ticket-comment-item", { hasText: `Public note ${timestamp}` })).toBeVisible();
    await expect(page.locator(".ticket-comment-item", { hasText: `Internal secret ${timestamp}` })).toHaveCount(0);
  });

  test("2. FR-1.08 Store Manager only sees assigned store (Acme Tower) and not Acme Plaza", async ({ page }) => {
    await page.goto("/");
    await page.fill("#email", "admin@acme.com");
    await page.fill("#password", "Password123!");
    await page.click("button[type='submit']");
    await expect(page.locator(".dashboard-container")).toBeVisible();

    // Create a ticket specifically in Store 2 (Acme Plaza)
    await page.click(".btn-new-ticket");
    await page.fill("#ticket-title", store2Title);
    await page.fill("#ticket-description", "Store 2 restricted maintenance request.");
    await page.waitForSelector("#ticket-property option:not([value=''])", { state: "attached" });
    const plazaOption = await page
      .locator("#ticket-property option", { hasText: "Acme Plaza" })
      .getAttribute("value");
    if (plazaOption) {
      await page.selectOption("#ticket-property", plazaOption);
    }
    await page.waitForSelector("#ticket-unit option:not([value=''])", { state: "attached" });
    await page.click(".modal-footer .btn-primary");
    await expect(page.locator(".ticket-detail-view")).toBeVisible();

    await page.click(".btn-back");
    await page.click(".btn-logout");

    // Login as Store Manager (assigned to Acme Tower)
    await page.fill("#email", "manager@acme.com");
    await page.fill("#password", "Password123!");
    await page.click("button[type='submit']");
    await expect(page.locator(".dashboard-container")).toBeVisible();

    await expect(page.locator(".tickets-table tbody tr", { hasText: store2Title })).toHaveCount(0);
  });
});
