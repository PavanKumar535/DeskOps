import { test, expect, type Page } from "@playwright/test";

interface MockOrg {
  id: string;
  code: string;
  name: string;
  description: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  address: string | null;
  website: string | null;
  timezone: string;
  createdAt: string;
  updatedAt: string;
  counts: {
    users: number;
    properties: number;
    units: number;
    tickets: number;
    teams: number;
  };
}

const ORG_ID = "11111111-2222-3333-4444-555555555555";

function makeOrganisation(overrides: Partial<MockOrg> = {}): MockOrg {
  return {
    id: ORG_ID,
    code: "ORG-ACME-4F9A",
    name: "Acme Facilities Management",
    description: "Enterprise multi-site commercial facilities desk.",
    contactEmail: "operations@acme.com",
    contactPhone: "+1 (415) 555-0140",
    address: "100 Market St, San Francisco, CA",
    website: "https://acme-facilities.example.com",
    timezone: "America/Los_Angeles",
    createdAt: "2026-11-14T09:30:00.000Z",
    updatedAt: "2026-12-20T14:15:00.000Z",
    counts: {
      users: 12,
      properties: 4,
      units: 36,
      tickets: 19,
      teams: 3,
    },
    ...overrides,
  };
}

async function mockHealthAndSocket(page: Page) {
  await page.route("**/health", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "success", message: "Healthy" }),
    })
  );
  await page.route("**/health/db", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "success" }),
    })
  );
  await page.route("**/socket.io/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/plain", body: "0{}" })
  );
}

test.describe("Organisation Management E2E Verification", () => {
  test("ORG_ADMIN views profile, copies identifiers, validates and updates organisation name across Navbar and Dashboard", async ({
    page,
  }) => {
    await mockHealthAndSocket(page);

    let currentOrg = makeOrganisation();
    let patchCalls = 0;

    await page.addInitScript(() => {
      localStorage.setItem("deskops_token", "org-admin-e2e-token");
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            (window as unknown as { __copiedText?: string }).__copiedText = text;
          },
        },
        configurable: true,
      });
    });

    await page.route("**/api/v1/**", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;

      if (path === "/api/v1/auth/me") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            status: "success",
            data: {
              user: {
                id: "admin-1",
                name: "Alice Admin",
                email: "admin@acme.com",
                role: "ORG_ADMIN",
                organisation: { id: currentOrg.id, name: currentOrg.name },
              },
            },
          }),
        });
      }

      if (path === "/api/v1/tickets") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { tickets: [] } }),
        });
      }

      if (path === "/api/v1/admin/users") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            status: "success",
            data: { users: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } },
          }),
        });
      }

      if (path === "/api/v1/admin/invitations") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            status: "success",
            data: { invitations: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } },
          }),
        });
      }

      if (path === "/api/v1/properties") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { properties: [] } }),
        });
      }

      if (path === "/api/v1/organisation" && req.method() === "GET") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { organisation: currentOrg } }),
        });
      }

      if (path === "/api/v1/organisation" && req.method() === "PATCH") {
        patchCalls += 1;
        const body = req.postDataJSON() as Record<string, string | null>;
        currentOrg = {
          ...currentOrg,
          ...body,
          updatedAt: "2026-12-26T12:40:00.000Z",
        };
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            status: "success",
            message: "Organisation profile updated successfully",
            data: { organisation: currentOrg },
          }),
        });
      }

      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/");

    // Verify profile & linked counts load from backend
    await expect(page.getByTestId("organisation-code")).toHaveText("ORG-ACME-4F9A");
    await expect(page.getByTestId("organisation-id")).toHaveText(ORG_ID);
    await expect(page.getByTestId("org-contact-email")).toHaveText("operations@acme.com");
    await expect(page.getByTestId("org-contact-phone")).toHaveText("+1 (415) 555-0140");
    await expect(page.getByTestId("org-address")).toHaveText("100 Market St, San Francisco, CA");
    await expect(page.getByTestId("org-website")).toHaveText("https://acme-facilities.example.com");
    await expect(page.getByTestId("org-timezone")).toHaveText("America/Los_Angeles");

    await expect(page.getByTestId("org-count-users")).toHaveText("12");
    await expect(page.getByTestId("org-count-properties")).toHaveText("4");
    await expect(page.getByTestId("org-count-units")).toHaveText("36");
    await expect(page.getByTestId("org-count-tickets")).toHaveText("19");
    await expect(page.getByTestId("org-count-teams")).toHaveText("3");

    // Copy UUID & Code buttons
    await page.getByRole("button", { name: "Copy organisation UUID" }).click();
    expect(
      await page.evaluate(() => (window as unknown as { __copiedText?: string }).__copiedText)
    ).toBe(ORG_ID);

    await page.getByRole("button", { name: "Copy organisation code" }).click();
    expect(
      await page.evaluate(() => (window as unknown as { __copiedText?: string }).__copiedText)
    ).toBe("ORG-ACME-4F9A");

    // Open edit mode and verify client-side validation blocks invalid submit
    await page.getByRole("button", { name: "Edit Profile" }).click();
    await page.fill("#org-name-input", "A");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.locator(".org-enterprise-card [role='alert']")).toContainText(
      "Organisation name must be between 2 and 120 characters"
    );
    expect(patchCalls).toBe(0);

    // Update valid organisation profile
    await page.fill("#org-name-input", "Acme Global Enterprise");
    await page.selectOption("#org-timezone-input", "Asia/Kolkata");
    await page.fill("#org-email-input", "desk@acme-global.com");
    await page.fill("#org-description-input", "Global enterprise workplace operations.");
    await page.getByRole("button", { name: "Save Changes" }).click();

    await expect(page.locator(".org-enterprise-card [role='status']")).toContainText(
      "Organisation profile updated and saved"
    );
    expect(patchCalls).toBe(1);

    // Updated name immediately propagates to Navbar, Sidebar, Overview, TicketList, Tenant Boundary & Profile
    await expect(page.locator(".navbar .user-org")).toHaveText("Acme Global Enterprise");
    await expect(page.locator(".sidebar-tenant .tenant-name b")).toHaveText(
      "Acme Global Enterprise"
    );
    await expect(page.locator("#organisation-profile-heading")).toHaveText(
      "Acme Global Enterprise"
    );
    await expect(page.getByTestId("org-timezone")).toHaveText("Asia/Kolkata");
    await expect(page.getByTestId("org-contact-email")).toHaveText("desk@acme-global.com");
  });

  test("non-admin roles see read-only organisation profile without edit controls, and error/retry state recovers", async ({
    page,
  }) => {
    await mockHealthAndSocket(page);

    let failOrganisationGet = true;
    const org = makeOrganisation();

    await page.addInitScript(() => {
      localStorage.setItem("deskops_token", "resident-e2e-token");
    });

    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;

      if (path === "/api/v1/auth/me") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            status: "success",
            data: {
              user: {
                id: "resident-1",
                name: "Robert Resident",
                email: "resident@acme.com",
                role: "RESIDENT",
                unitId: "unit-1",
                organisation: { id: org.id, name: org.name },
              },
            },
          }),
        });
      }

      if (path === "/api/v1/tickets") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { tickets: [] } }),
        });
      }

      if (path === "/api/v1/organisation") {
        if (failOrganisationGet) {
          return route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ status: "error", message: "Temporary database error" }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { organisation: org } }),
        });
      }

      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/");

    // Initial error state displays alert and Retry button
    await expect(page.locator(".org-enterprise-card [role='alert']")).toContainText(
      "Temporary database error"
    );
    failOrganisationGet = false;
    await page.getByRole("button", { name: "Retry" }).click();

    // After retry, profile renders in read-only mode without Edit Profile button
    await expect(page.getByTestId("organisation-code")).toHaveText("ORG-ACME-4F9A");
    await expect(page.locator(".org-access-pill")).toHaveText("Read-only access");
    await expect(page.getByRole("button", { name: "Edit Profile" })).toHaveCount(0);
  });
});
