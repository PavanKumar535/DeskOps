import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const demoOutputDir = path.join(repoRoot, "docs", "demo");
const tempVideoDir = path.join(repoRoot, "frontend", "test-results", "demo-video-tmp");

const BASE_URL = (
  process.env.PLAYWRIGHT_BASE_URL || "https://deskops-frontend-staging.onrender.com"
).replace(/\/$/, "");

const API_URL = (
  process.env.DEMO_API_URL ||
  (BASE_URL.includes("localhost")
    ? "http://localhost:5001"
    : "https://deskops-backend-staging.onrender.com")
).replace(/\/$/, "");

const DEMO_PASSWORD = "Password123!";
const VIDEO_VIEWPORT = { width: 1280, height: 720 };

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function validateConfig() {
  const errors = [];
  const rawBaseUrl = process.env.PLAYWRIGHT_BASE_URL;
  const rawApiUrl = process.env.DEMO_API_URL;

  if (rawBaseUrl !== undefined && !rawBaseUrl.trim()) {
    errors.push("PLAYWRIGHT_BASE_URL is set to an empty string. Provide a valid http(s) URL or unset it.");
  } else if (!isValidHttpUrl(BASE_URL)) {
    errors.push(`Invalid frontend URL "${BASE_URL}". Set PLAYWRIGHT_BASE_URL to a valid http:// or https:// URL.`);
  }

  if (rawApiUrl !== undefined && !rawApiUrl.trim()) {
    errors.push("DEMO_API_URL is set to an empty string. Provide a valid http(s) URL or unset it.");
  } else if (!isValidHttpUrl(API_URL)) {
    errors.push(`Invalid backend API URL "${API_URL}". Set DEMO_API_URL to a valid http:// or https:// URL.`);
  }

  if (!DEMO_PASSWORD || !DEMO_PASSWORD.trim()) {
    errors.push("DEMO_PASSWORD must be a non-empty string.");
  }

  if (!demoOutputDir || !tempVideoDir || demoOutputDir === tempVideoDir) {
    errors.push("Demo output and temporary video directories must be distinct, non-empty paths.");
  }

  if (VIDEO_VIEWPORT.width < 640 || VIDEO_VIEWPORT.height < 480) {
    errors.push(`Video viewport ${VIDEO_VIEWPORT.width}x${VIDEO_VIEWPORT.height} is too small (minimum 640x480).`);
  }

  if (errors.length > 0) {
    console.error("Demo recording aborted due to invalid configuration:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
}

async function showBanner(page, stepTitle, subtitle = "") {
  await page.evaluate(
    ({ title, sub }) => {
      let banner = document.getElementById("deskops-demo-banner");
      if (!banner) {
        banner = document.createElement("div");
        banner.id = "deskops-demo-banner";
        Object.assign(banner.style, {
          position: "fixed",
          bottom: "16px",
          right: "16px",
          zIndex: "999999",
          background: "rgba(15, 23, 42, 0.92)",
          color: "#f8fafc",
          padding: "12px 18px",
          borderRadius: "10px",
          borderLeft: "4px solid #3b82f6",
          boxShadow: "0 10px 25px rgba(0, 0, 0, 0.25)",
          fontFamily: "system-ui, -apple-system, sans-serif",
          maxWidth: "460px",
          pointerEvents: "none",
        });
        document.body.appendChild(banner);
      }
      banner.innerHTML = `
        <div style="font-size:13px;font-weight:700;letter-spacing:0.2px;color:#60a5fa;margin-bottom:2px;">
          ${title}
        </div>
        ${sub ? `<div style="font-size:12px;color:#cbd5e1;line-height:1.35;">${sub}</div>` : ""}
      `;
    },
    { title: stepTitle, sub: subtitle }
  );
}

async function loginAs(page, email, password = DEMO_PASSWORD) {
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("button[type='submit']");
  await page.locator(".dashboard-container").waitFor({ state: "visible", timeout: 15000 });
}

async function logout(page) {
  await page.click(".btn-logout");
  await page.locator(".login-card").waitFor({ state: "visible", timeout: 10000 });
}

async function runDemo() {
  validateConfig();

  fs.mkdirSync(demoOutputDir, { recursive: true });
  fs.mkdirSync(tempVideoDir, { recursive: true });

  const ts = Date.now();
  const primaryTitle = `Demo Primary Issue ${ts}`;
  const duplicateTitle = `Demo Duplicate Issue ${ts}`;
  const store2Title = `Demo Store2 Oxford Issue ${ts}`;

  const pageErrors = [];
  const serverErrors = [];

  console.log(`Starting DeskOps full demonstration against:\n  Frontend: ${BASE_URL}\n  Backend:  ${API_URL}`);

  const browser = await chromium.launch({
    headless: true,
    slowMo: 200,
  });

  const context = await browser.newContext({
    viewport: VIDEO_VIEWPORT,
    recordVideo: {
      dir: tempVideoDir,
      size: VIDEO_VIEWPORT,
    },
  });

  const page = await context.newPage();

  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  page.on("response", (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  page.on("dialog", async (dialog) => {
    await page.waitForTimeout(400);
    await dialog.accept();
  });

  try {
    // ---------------------------------------------------------
    // 1. OpenAPI /docs Interactive Documentation & Health Check
    // ---------------------------------------------------------
    console.log("Step 1/9: Checking Backend Health & OpenAPI /docs...");
    await page.goto(`${API_URL}/docs`, { waitUntil: "networkidle" });
    await page.locator("#swagger-ui").waitFor({ state: "visible", timeout: 15000 });
    await showBanner(
      page,
      "1/9 · API Health & OpenAPI /docs",
      "Verifying live Swagger UI API specification and health endpoints"
    );
    await page.waitForTimeout(1500);

    // ---------------------------------------------------------
    // 2. Authentication & Invalid Login Guardrail
    // ---------------------------------------------------------
    console.log("Step 2/9: Demonstrating Login & Invalid Credential Rejection...");
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.locator(".login-card").waitFor({ state: "visible", timeout: 15000 });
    await showBanner(
      page,
      "2/9 · Authentication & Security",
      "Verifying invalid credentials are rejected safely"
    );
    await page.fill("#email", "admin@acme.com");
    await page.fill("#password", "WrongPassword999!");
    await page.click("button[type='submit']");
    await page.locator(".alert-error").waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(1000);

    // ---------------------------------------------------------
    // 3. Resident Creates Primary Ticket & Duplicate Ticket
    // ---------------------------------------------------------
    console.log("Step 3/9: Resident creating primary and duplicate tickets...");
    await loginAs(page, "resident@acme.com");
    await showBanner(
      page,
      "3/9 · Ticket Creation (Resident)",
      "Raising primary ticket in Store 1 (Acme Tower)"
    );

    // Create Primary Ticket (Acme Tower)
    await page.click(".btn-new-ticket");
    await page.locator(".modal-content").waitFor({ state: "visible" });
    await page.fill("#ticket-title", primaryTitle);
    await page.fill("#ticket-description", "Main lobby AC unit leaking water onto floor tiles.");
    await page.selectOption("#ticket-priority", "HIGH");
    await page.selectOption("#ticket-category", "Plumbing");
    await page.waitForSelector("#ticket-property option:not([value=''])", { state: "attached" });
    const towerOption = await page
      .locator("#ticket-property option", { hasText: "Acme Tower" })
      .getAttribute("value");
    if (towerOption) {
      await page.selectOption("#ticket-property", towerOption);
    }
    await page.waitForSelector("#ticket-unit option:not([value=''])", { state: "attached" });
    await page.click(".modal-footer .btn-primary");
    await page.locator(".ticket-detail-view").waitFor({ state: "visible", timeout: 15000 });
    await page.waitForTimeout(900);

    // Create Duplicate Ticket (Acme Tower)
    await page.click(".btn-back");
    await page.locator(".tickets-section").waitFor({ state: "visible" });
    await showBanner(
      page,
      "3/9 · Duplicate Ticket Created",
      "Raising second ticket to demonstrate CR-1 Duplicate Ticket Merge"
    );
    await page.click(".btn-new-ticket");
    await page.locator(".modal-content").waitFor({ state: "visible" });
    await page.fill("#ticket-title", duplicateTitle);
    await page.fill("#ticket-description", "Duplicate report for lobby AC leak.");
    await page.selectOption("#ticket-priority", "MEDIUM");
    await page.selectOption("#ticket-category", "Plumbing");
    await page.waitForSelector("#ticket-property option:not([value=''])", { state: "attached" });
    if (towerOption) {
      await page.selectOption("#ticket-property", towerOption);
    }
    await page.waitForSelector("#ticket-unit option:not([value=''])", { state: "attached" });
    await page.click(".modal-footer .btn-primary");
    await page.locator(".ticket-detail-view").waitFor({ state: "visible", timeout: 15000 });

    const dupTagText = await page.locator(".ticket-id-tag").innerText();
    const duplicateShortId = dupTagText.replace("TICKET #", "").trim();

    // Add a public comment on duplicate ticket so we see it move on merge
    await page.fill("#ticket-comment", "Comment from duplicate ticket before merge.");
    await page.click("button:has-text('Post Comment')");
    await page.locator(".ticket-comment-item", { hasText: "Comment from duplicate ticket before merge." }).waitFor({ state: "visible" });
    await page.waitForTimeout(800);

    await logout(page);

    // ---------------------------------------------------------
    // 4. Full Ticket Lifecycle + Public/Internal Comments (Admin)
    // ---------------------------------------------------------
    console.log("Step 4/9: Full Lifecycle & Comments Privacy (Head Office Admin)...");
    await loginAs(page, "admin@acme.com");
    await showBanner(
      page,
      "4/9 · End-to-End Ticket Lifecycle",
      "NEW -> TRIAGED -> ASSIGNED -> IN_PROGRESS -> ON_HOLD -> RESOLVED -> CLOSED -> REOPENED"
    );

    // Also create a Store 2 (Acme Plaza) ticket for Store Manager isolation check
    await page.click(".btn-new-ticket");
    await page.locator(".modal-content").waitFor({ state: "visible" });
    await page.fill("#ticket-title", store2Title);
    await page.fill("#ticket-description", "Store 2 security shutter motor check.");
    await page.selectOption("#ticket-priority", "LOW");
    await page.waitForSelector("#ticket-property option:not([value=''])", { state: "attached" });
    const plazaOption = await page
      .locator("#ticket-property option", { hasText: "Acme Plaza" })
      .getAttribute("value");
    if (plazaOption) {
      await page.selectOption("#ticket-property", plazaOption);
    }
    await page.waitForSelector("#ticket-unit option:not([value=''])", { state: "attached" });
    await page.click(".modal-footer .btn-primary");
    await page.locator(".ticket-detail-view").waitFor({ state: "visible", timeout: 15000 });
    await page.click(".btn-back");
    await page.locator(".tickets-section").waitFor({ state: "visible" });

    // Open Primary Ticket
    await page.fill(".search-box input", primaryTitle);
    await page.waitForTimeout(400);
    await page.locator(".tickets-table tbody tr", { hasText: primaryTitle }).click();
    await page.locator(".ticket-detail-view").waitFor({ state: "visible" });

    // NEW -> TRIAGED
    await page.click(".btn-triage");
    await page.selectOption("#triage-prio", "URGENT");
    await page.fill("#triage-cat", "Critical Plumbing");
    await page.click(".modal-footer .btn-primary");
    await page.locator(".status-triaged").waitFor({ state: "visible", timeout: 10000 });

    // TRIAGED -> ASSIGNED
    await page.click(".btn-assign");
    await page.waitForSelector("#technician-select option", { state: "attached" });
    await page.click(".modal-footer .btn-primary");
    await page.locator(".status-assigned").waitFor({ state: "visible", timeout: 10000 });

    // ASSIGNED -> IN_PROGRESS -> ON_HOLD -> IN_PROGRESS
    await page.click(".btn-progress");
    await page.locator(".status-in_progress").waitFor({ state: "visible", timeout: 10000 });
    await page.click(".btn-hold");
    await page.locator(".status-on_hold").waitFor({ state: "visible", timeout: 10000 });
    await page.click(".btn-progress");
    await page.locator(".status-in_progress").waitFor({ state: "visible", timeout: 10000 });

    // Post Public + Internal Comments
    await showBanner(
      page,
      "5/9 · Public & Internal Comments",
      "Posting Public update and Staff-Only Internal Note"
    );
    await page.selectOption("#comment-visibility", "PUBLIC");
    await page.fill("#ticket-comment", "Public update: Technician inspecting valve.");
    await page.click("button:has-text('Post Comment')");
    await page.locator(".ticket-comment-item", { hasText: "Public update: Technician inspecting valve." }).waitFor({ state: "visible" });

    await page.selectOption("#comment-visibility", "INTERNAL");
    await page.fill("#ticket-comment", "Internal staff note: Escalate vendor invoice if needed.");
    await page.click("button:has-text('Post Comment')");
    await page.locator(".ticket-comment-item", { hasText: "Internal staff note: Escalate vendor invoice if needed." }).waitFor({ state: "visible" });
    await page.waitForTimeout(800);

    // Resolve -> Close -> Reopen
    await showBanner(
      page,
      "6/9 · Resolve, Close & Reopen",
      "Completing lifecycle and verifying chronological audit timeline"
    );
    await page.click(".btn-resolve");
    await page.fill("#resolution-notes", "Replaced faulty gasket and pressure-tested.");
    await page.click(".modal-footer .btn-primary");
    await page.locator(".status-resolved").waitFor({ state: "visible", timeout: 10000 });

    await page.click(".btn-close");
    await page.locator(".status-closed").waitFor({ state: "visible", timeout: 10000 });

    await page.click(".btn-reopen");
    await page.fill("#reopen-reason", "Reopening to inspect overnight condensation.");
    await page.click(".modal-footer .btn-primary");
    await page.locator(".status-reopened").waitFor({ state: "visible", timeout: 10000 });

    // ---------------------------------------------------------
    // 5. CR-1 Duplicate Ticket Merge
    // ---------------------------------------------------------
    console.log("Step 5/9: Demonstrating CR-1 Duplicate Ticket Merge...");
    await showBanner(
      page,
      "7/9 · CR-1 Duplicate Ticket Merge",
      `Merging duplicate #${duplicateShortId} and transferring its comment`
    );
    await page.click("button:has-text('Merge Duplicate Ticket')");
    await page.fill("#duplicate-ticket-id", duplicateShortId);
    await page.click(".modal-footer button:has-text('Confirm Merge')");
    await page.locator(".alert-success", { hasText: "Tickets merged successfully" }).waitFor({ state: "visible", timeout: 10000 });
    await page.locator(".ticket-comment-item", { hasText: "Comment from duplicate ticket before merge." }).waitFor({ state: "visible", timeout: 10000 });
    await page.locator(".timeline-item").first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(1000);

    await logout(page);

    // ---------------------------------------------------------
    // 6. Resident Comment Privacy Verification
    // ---------------------------------------------------------
    console.log("Step 6/9: Verifying Resident cannot view Internal Notes...");
    await loginAs(page, "resident@acme.com");
    await showBanner(
      page,
      "8/9 · Comment Privacy & FR-1.08 Store Rules",
      "Confirming Resident sees Public comments ONLY (Internal notes hidden)"
    );
    await page.fill(".search-box input", primaryTitle);
    await page.waitForTimeout(400);
    await page.locator(".tickets-table tbody tr", { hasText: primaryTitle }).click();
    await page.locator(".ticket-comment-item", { hasText: "Public update: Technician inspecting valve." }).waitFor({ state: "visible" });
    const internalVisible = await page
      .locator(".ticket-comment-item", { hasText: "Internal staff note:" })
      .count();
    if (internalVisible > 0) {
      throw new Error("Security failure: Resident can see INTERNAL staff comment!");
    }
    await page.waitForTimeout(800);
    await logout(page);

    // ---------------------------------------------------------
    // 7. FR-1.08 Store Manager Store Boundary
    // ---------------------------------------------------------
    console.log("Step 7/9: Verifying Store Manager FR-1.08 Store Boundaries...");
    await loginAs(page, "manager@acme.com");
    await showBanner(
      page,
      "8/9 · Coppergate Rule (FR-1.08)",
      "Store Manager sees Store 1 (Acme Tower) only; Store 2 (Acme Plaza) excluded"
    );
    const store2Count = await page.locator(".tickets-table tbody tr", { hasText: store2Title }).count();
    if (store2Count > 0) {
      throw new Error("FR-1.08 failure: Store Manager saw Store 2 (Acme Plaza) ticket!");
    }
    await page.waitForTimeout(1000);
    await logout(page);

    // ---------------------------------------------------------
    // 8. Multi-Tenant Isolation Check (NFR-01)
    // ---------------------------------------------------------
    console.log("Step 8/9: Verifying Multi-Tenant Security (Org A vs Org B)...");
    await loginAs(page, "admin@acme.com");
    await showBanner(
      page,
      "9/9 · Multi-Tenant Isolation (NFR-01)",
      "Running Cross-Tenant Protection check & switching to Apex Property Holdings"
    );
    await page.click("button:has-text('Test Cross-Tenant Protection')");
    await page.locator(".alert-success", { hasText: "Security Check Passed" }).waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(900);

    await logout(page);
    await loginAs(page, "admin@apex.com");
    await page.locator(".meta-value", { hasText: "Apex Property Holdings" }).waitFor({ state: "visible" });
    await showBanner(
      page,
      "Demo Complete · All Checks Passed",
      "Zero server 5xx errors and zero uncaught frontend exceptions"
    );
    await page.waitForTimeout(1500);

    if (pageErrors.length > 0) {
      throw new Error(`Uncaught page errors detected: ${pageErrors.join(" | ")}`);
    }
    if (serverErrors.length > 0) {
      throw new Error(`HTTP 5xx server errors detected: ${serverErrors.join(" | ")}`);
    }

    console.log("All demonstration steps passed cleanly with 0 page errors and 0 5xx responses!");
  } finally {
    const video = page.video();
    await context.close();
    await browser.close();

    if (video) {
      const recordedPath = await video.path();
      const targetPath = path.join(demoOutputDir, "deskops-full-demo.webm");
      fs.copyFileSync(recordedPath, targetPath);
      fs.rmSync(tempVideoDir, { recursive: true, force: true });
      const stats = fs.statSync(targetPath);
      console.log(`\nDemonstration video saved to:\n  ${targetPath} (${(stats.size / (1024 * 1024)).toFixed(2)} MB)`);
    }
  }
}

runDemo().catch((err) => {
  console.error("Demo recording failed:", err);
  process.exit(1);
});
