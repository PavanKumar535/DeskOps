import { test, expect } from "@playwright/test";

async function signInAsAdmin(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.fill("#email", "admin@acme.com");
  await page.fill("#password", "Password123!");
  await page.click("button[type='submit']");
  await expect(page.locator(".dashboard-container")).toBeVisible();
}

test.describe("Theme, compact native selects, and responsive workspace", () => {
  test("theme selection persists after refresh and the dashboard fits mobile width", async ({ page }) => {
    await signInAsAdmin(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.getByRole("button", { name: "Switch to light mode" }).click();
    await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe("light");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.reload();
    await expect(page.locator(".dashboard-container")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    for (const width of [1920, 1440, 1366, 768, 390, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: "Organisation" }).click();
    await expect(page.locator(".org-enterprise-card").first()).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await page.getByRole("link", { name: "Users" }).click();
    await expect(page.locator("#users.admin-page")).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await page.getByRole("link", { name: "Business hours and calendar" }).click();
    await expect(page.locator(".calendar-panel").first()).toHaveCSS("background-color", "rgb(255, 255, 255)");

    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("ticket creation uses compact native selects with only their own options", async ({ page }) => {
    await signInAsAdmin(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: /New Ticket|Create Ticket/i }).click();

    const modal = page.locator(".modal-content");
    await expect(modal).toBeVisible();
    const priority = page.locator("#ticket-priority");
    await expect(priority).toBeVisible();
    await expect(priority.locator("option")).toHaveCount(4);
    expect(await priority.evaluate((element) => getComputedStyle(element).appearance)).toBe("auto");

    await priority.selectOption("HIGH");
    await expect(priority).toHaveValue("HIGH");
    await expect(modal).toBeVisible();
    await expect(page.locator("input[type='range']")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
