import { test, expect, type Page, type Route } from "@playwright/test";

interface MockUser {
  id: string;
  name: string;
  email: string;
  role: "ORG_ADMIN" | "STAFF" | "TECHNICIAN" | "RESIDENT";
  organisation: { id: string; name: string };
}

interface MockTicket {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  category: string;
  property: { id: string; name: string; address: string };
  unit: { id: string; unitNumber: string };
  creator: { id: string; name: string; email: string; role: string };
  assignedTo: { id: string; name: string; email: string; role: string } | null;
  resolvedAt?: string | null;
  closedAt?: string | null;
  reopenUntil?: string | null;
  events: Array<{
    id: string;
    ticketId: string;
    eventType: string;
    previousStatus?: string | null;
    newStatus?: string | null;
    description?: string | null;
    createdAt: string;
    actor: { id: string; name: string; email: string; role: string };
  }>;
  attachments: unknown[];
  createdAt: string;
}

const ORG = { id: "org-acme", name: "Acme Facilities Management" };

const USERS: Record<MockUser["role"], MockUser> = {
  ORG_ADMIN: {
    id: "user-admin",
    name: "Alice Admin",
    email: "admin@acme.com",
    role: "ORG_ADMIN",
    organisation: ORG,
  },
  STAFF: {
    id: "user-staff",
    name: "Marcus Manager",
    email: "manager@acme.com",
    role: "STAFF",
    organisation: ORG,
  },
  TECHNICIAN: {
    id: "user-tech",
    name: "Tom Technician",
    email: "tech@acme.com",
    role: "TECHNICIAN",
    organisation: ORG,
  },
  RESIDENT: {
    id: "user-resident",
    name: "Robert Resident",
    email: "resident@acme.com",
    role: "RESIDENT",
    organisation: ORG,
  },
};

function makeTicket(overrides: Partial<MockTicket> = {}): MockTicket {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    title: "Leaking boiler valve",
    description: "Boiler room valve leaking onto hallway floor.",
    status: "NEW",
    priority: "HIGH",
    category: "Plumbing",
    property: { id: "prop-1", name: "Acme Tower", address: "100 Market St" },
    unit: { id: "unit-1", unitNumber: "101" },
    creator: USERS.RESIDENT,
    assignedTo: USERS.TECHNICIAN,
    reopenUntil: new Date(Date.now() + 86_400_000).toISOString(),
    events: [
      {
        id: "evt-1",
        ticketId: "11111111-1111-1111-1111-111111111111",
        eventType: "TICKET_CREATED",
        newStatus: "NEW",
        description: "Ticket created",
        createdAt: new Date().toISOString(),
        actor: USERS.RESIDENT,
      },
    ],
    attachments: [],
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

async function mockHealthRoutes(page: Page) {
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
}

/**
 * Lightweight Engine.IO v4 HTTP long-polling mock to verify real socket.io-client
 * connection count, ticket:changed push delivery, and reconnect synchronization.
 */
async function setupEngineIoMock(page: Page) {
  let handshakeCount = 0;
  let pendingPollRoute: Route | null = null;
  let queuedPackets: string[] = [];

  await page.route("**/socket.io/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const sid = url.searchParams.get("sid");

    if (req.method() === "GET" && !sid) {
      handshakeCount += 1;
      await route.fulfill({
        status: 200,
        contentType: "text/plain; charset=UTF-8",
        body: `0${JSON.stringify({
          sid: `sid-${handshakeCount}`,
          upgrades: [],
          pingInterval: 25000,
          pingTimeout: 20000,
          maxPayload: 1000000,
        })}`,
      });
      return;
    }

    if (req.method() === "POST" && sid) {
      await route.fulfill({
        status: 200,
        contentType: "text/plain; charset=UTF-8",
        body: "ok",
      });
      // Queue namespace connect + socket:ready right after client sends 40
      queuedPackets.push('40{"sid":"sock-1"}');
      queuedPackets.push('42["socket:ready",{"connected":true}]');
      if (pendingPollRoute) {
        const poll = pendingPollRoute;
        pendingPollRoute = null;
        const payload = queuedPackets.join("\x1e");
        queuedPackets = [];
        await poll.fulfill({
          status: 200,
          contentType: "text/plain; charset=UTF-8",
          body: payload,
        });
      }
      return;
    }

    if (req.method() === "GET" && sid) {
      if (queuedPackets.length > 0) {
        const payload = queuedPackets.join("\x1e");
        queuedPackets = [];
        await route.fulfill({
          status: 200,
          contentType: "text/plain; charset=UTF-8",
          body: payload,
        });
        return;
      }
      pendingPollRoute = route;
    }
  });

  return {
    getHandshakeCount: () => handshakeCount,
    pushTicketChanged: async (ticketId: string, action = "comment_added") => {
      const packet = `42["ticket:changed",${JSON.stringify({
        ticketId,
        action,
        updatedAt: new Date().toISOString(),
      })}]`;
      if (pendingPollRoute) {
        const poll = pendingPollRoute;
        pendingPollRoute = null;
        await poll.fulfill({
          status: 200,
          contentType: "text/plain; charset=UTF-8",
          body: packet,
        });
      } else {
        queuedPackets.push(packet);
      }
    },
    forceDisconnectAndReconnect: async () => {
      if (pendingPollRoute) {
        const poll = pendingPollRoute;
        pendingPollRoute = null;
        await poll.abort("failed");
      }
    },
  };
}

test.describe("Phase 1 Frontend Stability & Regression Verification", () => {
  test("1. REOPENED ticket supports TRIAGED, ASSIGNED, and IN_PROGRESS transitions", async ({
    page,
  }) => {
    await mockHealthRoutes(page);
    await setupEngineIoMock(page);

    let currentTicket = makeTicket({ status: "REOPENED" });
    const transitionLog: string[] = [];

    await page.addInitScript(() => {
      localStorage.setItem("deskops_token", "valid-admin-token");
    });

    await page.route("**/api/v1/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;

      if (path === "/api/v1/auth/me") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { user: USERS.ORG_ADMIN } }),
        });
      }
      if (path === "/api/v1/tickets" && req.method() === "GET") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { tickets: [currentTicket] } }),
        });
      }
      if (path === `/api/v1/tickets/${currentTicket.id}` && req.method() === "GET") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { ticket: currentTicket } }),
        });
      }
      if (path.endsWith("/events")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { events: currentTicket.events } }),
        });
      }
      if (path.endsWith("/comments")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { comments: [] } }),
        });
      }
      if (path.endsWith("/status") && req.method() === "PATCH") {
        const body = JSON.parse(req.postData() || "{}") as { status: string };
        transitionLog.push(`PATCH:${body.status}`);
        currentTicket = { ...currentTicket, status: body.status };
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { ticket: currentTicket } }),
        });
      }
      if (path.endsWith("/triage") && req.method() === "POST") {
        transitionLog.push("POST:TRIAGED");
        currentTicket = { ...currentTicket, status: "TRIAGED" };
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { ticket: currentTicket } }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/");
    await page.locator(".tickets-table tbody tr").first().click();

    await expect(page.locator(".status-reopened")).toHaveText("REOPENED");
    // All three backend-supported REOPENED transitions are available
    await expect(page.locator(".btn-triage")).toHaveText("Re-Triage Ticket");
    await expect(page.locator("button:has-text('Return to Assigned')")).toBeVisible();
    await expect(page.locator(".btn-progress")).toHaveText("Resume Work");

    // Verify REOPENED -> ASSIGNED
    await page.click("button:has-text('Return to Assigned')");
    await expect(page.locator(".status-assigned")).toHaveText("ASSIGNED");

    // Reset to REOPENED via reload and verify REOPENED -> TRIAGED
    currentTicket = makeTicket({ status: "REOPENED" });
    await page.click(".btn-refresh");
    await expect(page.locator(".status-reopened")).toHaveText("REOPENED");
    await page.click(".btn-triage");
    await page.click(".modal-footer .btn-primary");
    await expect(page.locator(".status-triaged")).toHaveText("TRIAGED");

    // Reset to REOPENED and verify REOPENED -> IN_PROGRESS
    currentTicket = makeTicket({ status: "REOPENED" });
    await page.click(".btn-refresh");
    await expect(page.locator(".status-reopened")).toHaveText("REOPENED");
    await page.click(".btn-progress");
    await expect(page.locator(".status-in_progress")).toHaveText("IN_PROGRESS");

    expect(transitionLog).toEqual([
      "PATCH:ASSIGNED",
      "POST:TRIAGED",
      "PATCH:IN_PROGRESS",
    ]);
  });

  test("2. Role-based lifecycle button visibility across RESIDENT, TECHNICIAN, STAFF, and ORG_ADMIN", async ({
    page,
  }) => {
    await mockHealthRoutes(page);
    await setupEngineIoMock(page);

    let activeUser: MockUser = USERS.RESIDENT;
    let activeTicket: MockTicket = makeTicket({ status: "NEW" });

    await page.addInitScript(() => {
      localStorage.setItem("deskops_token", "role-test-token");
    });

    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;

      if (path === "/api/v1/auth/me") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { user: activeUser } }),
        });
      }
      if (path === "/api/v1/tickets") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { tickets: [activeTicket] } }),
        });
      }
      if (path === `/api/v1/tickets/${activeTicket.id}`) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { ticket: activeTicket } }),
        });
      }
      if (path.endsWith("/events")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { events: [] } }),
        });
      }
      if (path.endsWith("/comments")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { comments: [] } }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    // RESIDENT on NEW ticket: no staff/tech/merge actions
    await page.goto("/");
    await page.locator(".tickets-table tbody tr").first().click();
    await expect(page.locator(".btn-triage")).toHaveCount(0);
    await expect(page.locator(".btn-assign")).toHaveCount(0);
    await expect(page.locator(".btn-progress")).toHaveCount(0);
    await expect(page.locator(".btn-resolve")).toHaveCount(0);
    await expect(page.locator(".btn-close")).toHaveCount(0);
    await expect(page.locator("button:has-text('Merge Duplicate Ticket')")).toHaveCount(0);
    await expect(page.locator(".ticket-actions-toolbar")).toContainText(
      "No actions available for your role in NEW status"
    );

    // RESIDENT on CLOSED ticket (within reopen window): only Reopen Ticket visible
    activeTicket = makeTicket({ status: "CLOSED" });
    await page.click(".btn-refresh");
    await expect(page.locator(".btn-reopen")).toBeVisible();
    await expect(page.locator("button:has-text('Merge Duplicate Ticket')")).toHaveCount(0);

    // TECHNICIAN on TRIAGED, IN_PROGRESS, RESOLVED, CLOSED, REOPENED
    activeUser = USERS.TECHNICIAN;
    activeTicket = makeTicket({ status: "TRIAGED" });
    await page.reload();
    await page.locator(".tickets-table tbody tr").first().click();
    await expect(page.locator(".btn-assign")).toHaveCount(0);
    await expect(page.locator("button:has-text('Merge Duplicate Ticket')")).toHaveCount(0);

    activeTicket = makeTicket({ status: "IN_PROGRESS" });
    await page.click(".btn-refresh");
    await expect(page.locator(".btn-hold")).toBeVisible();
    await expect(page.locator(".btn-resolve")).toBeVisible();
    await expect(page.locator("button:has-text('Merge Duplicate Ticket')")).toHaveCount(0);

    activeTicket = makeTicket({ status: "RESOLVED" });
    await page.click(".btn-refresh");
    await expect(page.locator(".btn-close")).toHaveCount(0);

    activeTicket = makeTicket({ status: "REOPENED" });
    await page.click(".btn-refresh");
    await expect(page.locator(".btn-progress")).toHaveText("Resume Work");
    await expect(page.locator(".btn-triage")).toHaveCount(0);
    await expect(page.locator("button:has-text('Return to Assigned')")).toHaveCount(0);

    // STAFF on RESOLVED ticket: Close Ticket & Merge visible
    activeUser = USERS.STAFF;
    activeTicket = makeTicket({ status: "RESOLVED" });
    await page.reload();
    await page.locator(".tickets-table tbody tr").first().click();
    await expect(page.locator(".btn-close")).toBeVisible();
    await expect(page.locator("button:has-text('Merge Duplicate Ticket')")).toBeVisible();
  });

  test("3. Socket.IO uses single connection, preserves unsaved comment draft & open modal on ticket:changed, and syncs on reconnect", async ({
    page,
  }) => {
    await mockHealthRoutes(page);
    const socketMock = await setupEngineIoMock(page);

    let ticketVersion = 1;
    let ticketListFetchCount = 0;
    let ticketDetailFetchCount = 0;

    await page.addInitScript(() => {
      localStorage.setItem("deskops_token", "socket-test-token");
    });

    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;

      if (path === "/api/v1/auth/me") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { user: USERS.ORG_ADMIN } }),
        });
      }
      if (path === "/api/v1/tickets") {
        ticketListFetchCount += 1;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            status: "success",
            data: { tickets: [makeTicket({ title: `Boiler v${ticketVersion}` })] },
          }),
        });
      }
      if (path === "/api/v1/tickets/11111111-1111-1111-1111-111111111111") {
        ticketDetailFetchCount += 1;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            status: "success",
            data: { ticket: makeTicket({ title: `Boiler v${ticketVersion}` }) },
          }),
        });
      }
      if (path.endsWith("/events")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { events: [] } }),
        });
      }
      if (path.endsWith("/comments")) {
        const comments =
          ticketVersion > 1
            ? [
                {
                  id: "c-remote",
                  message: "Remote teammate update",
                  visibility: "PUBLIC",
                  createdAt: new Date().toISOString(),
                  author: USERS.STAFF,
                },
              ]
            : [];
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { comments } }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/");
    await page.locator(".tickets-table tbody tr").first().click();
    await expect(page.locator(".ticket-title")).toHaveText("Boiler v1");

    // Wait briefly to confirm only ONE Socket.IO handshake occurred (not 2)
    await page.waitForTimeout(300);
    expect(socketMock.getHandshakeCount()).toBe(1);

    // User types an unsaved comment AND opens the Triage modal
    await page.fill("#ticket-comment", "Unsaved draft in progress");
    await page.click(".btn-triage");
    await expect(page.locator(".modal-content h3")).toHaveText("Triage Ticket");
    await page.fill("#triage-cat", "Boiler Room");

    // Push remote ticket:changed event while modal & draft are active
    ticketVersion = 2;
    await socketMock.pushTicketChanged(
      "11111111-1111-1111-1111-111111111111",
      "comment_added"
    );

    // Verify background update applied WITHOUT unmounting modal or wiping draft/modal input
    await expect(page.locator(".ticket-title")).toHaveText("Boiler v2");
    await expect(page.locator(".ticket-comments-list")).toContainText(
      "Remote teammate update"
    );
    await expect(page.locator(".modal-content h3")).toHaveText("Triage Ticket");
    await expect(page.locator("#triage-cat")).toHaveValue("Boiler Room");
    await expect(page.locator("#ticket-comment")).toHaveValue(
      "Unsaved draft in progress"
    );

    // Simulate network drop and reconnect -> verify re-sync fetches run
    const listCountBeforeReconnect = ticketListFetchCount;
    const detailCountBeforeReconnect = ticketDetailFetchCount;
    ticketVersion = 3;
    await socketMock.forceDisconnectAndReconnect();

    await expect(page.locator(".ticket-title")).toHaveText("Boiler v3", {
      timeout: 10000,
    });
    expect(ticketListFetchCount).toBeGreaterThan(listCountBeforeReconnect);
    expect(ticketDetailFetchCount).toBeGreaterThan(detailCountBeforeReconnect);
  });

  test("4. Auth survives temporary network/5xx errors, safely parses non-JSON, and clears only on 401", async ({
    page,
  }) => {
    await mockHealthRoutes(page);
    await setupEngineIoMock(page);

    let authMeBehavior: "network_error" | "html_502" | "success" | "401" =
      "network_error";

    await page.addInitScript(() => {
      if (!sessionStorage.getItem("init_token_set")) {
        localStorage.setItem("deskops_token", "persisted-jwt-token");
        sessionStorage.setItem("init_token_set", "1");
      }
    });

    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;

      if (path === "/api/v1/auth/me") {
        if (authMeBehavior === "network_error") {
          return route.abort("failed");
        }
        if (authMeBehavior === "html_502") {
          return route.fulfill({
            status: 502,
            contentType: "text/html",
            body: "<html><body><h1>502 Bad Gateway</h1></body></html>",
          });
        }
        if (authMeBehavior === "401") {
          return route.fulfill({
            status: 401,
            contentType: "application/json",
            body: JSON.stringify({ status: "error", message: "Token has expired" }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { user: USERS.ORG_ADMIN } }),
        });
      }

      if (path === "/api/v1/tickets") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { tickets: [] } }),
        });
      }

      return route.fulfill({ status: 404, body: "{}" });
    });

    // 1. Network error on /auth/me preserves token and shows Retry UI
    await page.goto("/");
    await expect(page.locator("h3:has-text('Session Connection Issue')")).toBeVisible();
    expect(
      await page.evaluate(() => localStorage.getItem("deskops_token"))
    ).toBe("persisted-jwt-token");

    // 2. HTTP 502 HTML response on Retry preserves token and does not throw JSON crash
    authMeBehavior = "html_502";
    await page.click("button:has-text('Retry Connection')");
    await expect(page.locator(".alert-error")).toContainText("Server error (HTTP 502)");
    expect(
      await page.evaluate(() => localStorage.getItem("deskops_token"))
    ).toBe("persisted-jwt-token");

    // 3. Recovery restores Dashboard with existing token
    authMeBehavior = "success";
    await page.click("button:has-text('Retry Connection')");
    await expect(page.locator(".dashboard-container")).toBeVisible();

    // 4. Confirmed HTTP 401 on reload clears token and shows Login
    authMeBehavior = "401";
    await page.reload();
    await expect(page.locator(".login-card")).toBeVisible();
    expect(
      await page.evaluate(() => localStorage.getItem("deskops_token"))
    ).toBeNull();
  });

  test("5. React ErrorBoundary catches unexpected render errors gracefully", async ({
    page,
  }) => {
    await mockHealthRoutes(page);
    await setupEngineIoMock(page);

    await page.addInitScript(() => {
      localStorage.setItem("deskops_token", "err-boundary-token");
    });

    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;

      if (path === "/api/v1/auth/me") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { user: USERS.ORG_ADMIN } }),
        });
      }
      if (path === "/api/v1/tickets") {
        // Malformed ticket missing priority triggers runtime render TypeError in TicketList
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            status: "success",
            data: { tickets: [{ ...makeTicket(), priority: undefined }] },
          }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/");
    await expect(page.locator("h3:has-text('Something went wrong')")).toBeVisible();
    await expect(page.locator("button:has-text('Try Again')")).toBeVisible();
    await expect(page.locator("button:has-text('Reload Page')")).toBeVisible();
  });
});
