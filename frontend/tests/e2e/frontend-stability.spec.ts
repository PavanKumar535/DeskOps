import { test, expect, type Page, type Route } from "@playwright/test";

interface MockUser {
  id: string;
  name: string;
  email: string;
  role: "ORG_ADMIN" | "STAFF" | "TECHNICIAN" | "RESIDENT";
  unitId?: string | null;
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
    unitId: "unit-1",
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
  test("sign up validates confirmation, reports invitation errors, and returns to sign in", async ({ page }) => {
    await mockHealthRoutes(page);
    let registrationAttempts = 0;
    await page.route("**/api/v1/auth/register", async (route) => {
      registrationAttempts += 1;
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ status: "error", message: "Invitation is invalid, expired, or already used" }),
      });
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Sign in to your workspace" })).toBeVisible();
    await expect(page.locator("#organisation-id")).toHaveCount(0);
    await page.getByRole("button", { name: "Sign Up" }).click();
    await page.getByLabel("Full Name").fill("Invitee Name");
    await page.getByLabel("Invitation Token").fill("x".repeat(43));
    await page.getByLabel("Email Address").fill("invitee@example.test");
    await page.getByLabel("Password", { exact: true }).fill("Password123!");
    await page.getByLabel("Confirm Password").fill("Different123!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("alert")).toContainText("Passwords do not match");
    expect(registrationAttempts).toBe(0);

    await page.getByLabel("Confirm Password").fill("Password123!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("alert")).toContainText("Invitation is invalid, expired, or already used");
    expect(registrationAttempts).toBe(1);
    await page.getByRole("button", { name: "Sign In" }).first().click();
    await expect(page.getByRole("heading", { name: "Sign in to your workspace" })).toBeVisible();
  });

  test("secure invitation link fragment opens signup with its token prefilled", async ({ page }) => {
    const token = "secure-invitation-token-value-1234567890";
    await page.goto(`/#invite?token=${encodeURIComponent(token)}`);
    await expect(page.getByRole("button", { name: "Sign Up" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByLabel("Invitation Token")).toHaveValue(token);
  });

  test("invited signup signs in, and sidebar navigation follows hash refresh and browser history", async ({ page }) => {
    const user: MockUser = { ...USERS.STAFF, id: "user-invited", name: "Invited Teammate", email: "invite@example.test" };
    const navigableTicket = makeTicket();
    await mockHealthRoutes(page);
    await page.route("**/api/v1/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/v1/auth/register") {
        const payload = request.postDataJSON();
        expect(payload).toMatchObject({ name: "Invited Teammate", email: user.email, invitationToken: "invite-token-value-12345678901234567890", password: "Password123!", confirmPassword: "Password123!" });
        expect(payload.role).toBeUndefined();
        return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ status: "success", data: { userId: user.id } }) });
      }
      if (path === "/api/v1/auth/login") {
        expect(request.postDataJSON()).toEqual({ email: user.email, password: "Password123!" });
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { token: "test-session-token", user } }) });
      }
      if (path === "/api/v1/auth/me") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { user } }) });
      }
      if (path === "/api/v1/tickets") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { tickets: [navigableTicket] } }) });
      }
      if (path === `/api/v1/tickets/${navigableTicket.id}`) {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { ticket: navigableTicket } }) });
      }
      if (path.endsWith("/events")) {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { events: navigableTicket.events } }) });
      }
      if (path.endsWith("/comments")) {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { comments: [] } }) });
      }
      if (path === "/api/v1/properties") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { properties: [] } }) });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: {} }) });
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Sign in to your workspace" })).toBeVisible();
    await page.getByRole("button", { name: "Sign Up" }).click();
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await page.getByLabel("Full Name").fill(user.name);
    await page.getByLabel("Invitation Token").fill("invite-token-value-12345678901234567890");
    await page.getByLabel("Email Address").fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill("Password123!");
    await page.getByLabel("Confirm Password").fill("Password123!");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("status")).toContainText("Your account is ready");
    await page.getByLabel("Password", { exact: true }).fill("Password123!");
    await page.getByRole("button", { name: "Sign In" }).last().click();
    await expect(page.getByRole("heading", { name: /Good to have you here/ })).toBeVisible();

    const ticketQueue = page.getByRole("link", { name: /Ticket queue/ });
    await ticketQueue.click();
    await expect(ticketQueue).toHaveClass(/active/);
    await page.reload();
    await expect(page.getByRole("link", { name: /Ticket queue/ })).toHaveClass(/active/);
    await page.getByRole("link", { name: "Organisation" }).click();
    await expect(page.getByRole("link", { name: "Organisation" })).toHaveClass(/active/);
    await page.goBack();
    await expect(page.getByRole("link", { name: /Ticket queue/ })).toHaveClass(/active/);
    await page.locator(".tickets-table tbody tr").first().click();
    await expect(page.locator(".ticket-detail-view")).toBeVisible();
    await expect(page.getByRole("link", { name: /Ticket queue/ })).toHaveClass(/active/);
    await expect(page).toHaveURL(/#ticket-queue\//);
    await page.reload();
    await expect(page.locator(".ticket-detail-view")).toBeVisible();
    await page.goBack();
    await expect(page.locator(".tickets-section")).toBeVisible();
    await expect(page.getByRole("link", { name: /Ticket queue/ })).toHaveClass(/active/);
  });

  test("A silent Socket.IO list sync completes an active refresh loading state", async ({ page }) => {
    await mockHealthRoutes(page);
    const socketMock = await setupEngineIoMock(page);
    let delayNextListRequest = false;

    await page.addInitScript(() => {
      localStorage.setItem("deskops_token", "refresh-race-token");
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
        if (delayNextListRequest) {
          delayNextListRequest = false;
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { tickets: [makeTicket()] } }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/");
    await expect(page.locator(".tickets-section")).toBeVisible();
    delayNextListRequest = true;
    await page.locator(".tickets-section .btn-refresh").click();
    await page.waitForTimeout(100);
    await socketMock.pushTicketChanged("11111111-1111-1111-1111-111111111111");
    await expect(page.locator(".tickets-section .btn-refresh")).toHaveText("Refresh");
    await expect(page.locator(".tickets-section .btn-refresh")).toBeEnabled();
    await page.waitForTimeout(1200);
    await expect(page.locator(".tickets-section .btn-refresh")).toHaveText("Refresh");
  });

  test("A silent Socket.IO detail sync completes initial TicketDetail loading state", async ({ page }) => {
    await mockHealthRoutes(page);
    const socketMock = await setupEngineIoMock(page);
    const ticket = makeTicket();
    let detailCalls = 0;

    await page.addInitScript(() => {
      localStorage.setItem("deskops_token", "detail-race-token");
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
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { tickets: [ticket] } }),
        });
      }
      if (path === `/api/v1/tickets/${ticket.id}`) {
        detailCalls += 1;
        if (detailCalls === 1) {
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { ticket } }),
        });
      }
      if (path === `/api/v1/tickets/${ticket.id}/events`) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { events: ticket.events } }),
        });
      }
      if (path === `/api/v1/tickets/${ticket.id}/comments`) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "success", data: { comments: [] } }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/");
    await expect(page.locator(".tickets-table tbody tr").first()).toBeVisible();
    await page.locator(".tickets-table tbody tr").first().click();
    await page.waitForTimeout(100);
    await socketMock.pushTicketChanged(ticket.id);
    await expect(page.locator(".ticket-detail-view")).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(1200);
    await expect(page.locator(".ticket-detail-view")).toBeVisible();
  });

  test("1. Legacy REOPENED tickets must be triaged and unassigned before work", async ({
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
        currentTicket = { ...currentTicket, status: "TRIAGED", assignedTo: null };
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
    // Legacy REOPENED can only be normalized by staff/admin through triage.
    await expect(page.locator(".btn-triage")).toHaveText("Re-Triage Ticket");
    await expect(page.locator(".btn-progress")).toHaveCount(0);
    await expect(page.locator("button:has-text('Return to Assigned')")).toHaveCount(0);
    await page.click(".btn-triage");
    await page.click(".modal-footer .btn-primary");
    await expect(page.locator(".status-triaged")).toHaveText("TRIAGED");
    expect(currentTicket.assignedTo).toBeNull();
    expect(transitionLog).toEqual(["POST:TRIAGED"]);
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
    await expect(page.locator(".ticket-detail-view")).toBeVisible();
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
    await expect(page.locator(".btn-progress")).toHaveCount(0);
    await expect(page.locator(".btn-triage")).toHaveCount(0);

    // STAFF on RESOLVED ticket: Close Ticket & Merge visible
    activeUser = USERS.STAFF;
    activeTicket = makeTicket({ status: "RESOLVED" });
    await page.reload();
    await expect(page.locator(".ticket-detail-view")).toBeVisible();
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

  test("Login keeps its password control accessible without mobile overflow", async ({ page }) => {
    await mockHealthRoutes(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.locator(".login-story")).toBeVisible();
    await expect(page.locator(".login-card")).toBeVisible();
    await expect(page.locator(".login-brand-name")).toContainText("DeskOps");
    await expect(page.locator("#password")).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(page.locator("#password")).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(page.locator("#password")).toHaveAttribute("type", "password");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("Residents can create tickets only for their assigned unit on mobile layout", async ({ page }) => {
    await mockHealthRoutes(page);
    await setupEngineIoMock(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem("deskops_token", "resident-unit-token"));
    let createdTicket: MockTicket | null = makeTicket({ assignedTo: null });
    let submittedTicket: Record<string, unknown> | null = null;

    await page.route("**/api/v1/**", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === "/api/v1/auth/me") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { user: USERS.RESIDENT } }) });
      }
      if (path === "/api/v1/tickets" && req.method() === "GET") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { tickets: createdTicket ? [createdTicket] : [] } }) });
      }
      if (path === "/api/v1/properties") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { properties: [
          { id: "prop-other", name: "Other Property", units: [{ id: "unit-other", unitNumber: "201" }] },
          { id: "prop-home", name: "Resident Home", units: [{ id: "unit-1", unitNumber: "101" }] },
        ] } }) });
      }
      if (path === "/api/v1/tickets" && req.method() === "POST") {
        submittedTicket = JSON.parse(req.postData() || "{}");
        createdTicket = makeTicket({ status: "NEW", assignedTo: null, property: { id: "prop-home", name: "Resident Home", address: "" }, unit: { id: "unit-1", unitNumber: "101" } });
        return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ status: "success", data: { ticket: createdTicket } }) });
      }
      if (path.endsWith("/events")) {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { events: createdTicket?.events || [] } }) });
      }
      if (path.endsWith("/comments")) {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { comments: [] } }) });
      }
      if (path.startsWith("/api/v1/tickets/") && req.method() === "GET") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data: { ticket: createdTicket } }) });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/");
    await expect(page.locator(".ticket-mobile-card")).toHaveCount(1);
    await expect(page.locator(".tickets-table")).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.click(".btn-new-ticket");
    await expect(page.locator("#ticket-property")).toHaveCount(0);
    await expect(page.locator("#ticket-unit")).toHaveCount(0);
    await expect(page.locator(".resident-unit-lock")).toContainText("Unit 101");
    await page.fill("#ticket-title", "Resident mobile request");
    await page.fill("#ticket-description", "A maintenance issue in my assigned unit.");
    await page.click(".modal-footer .btn-primary");
    await expect(page.locator(".ticket-detail-view")).toBeVisible();
    expect(submittedTicket?.propertyId).toBe("prop-home");
    expect(submittedTicket?.unitId).toBe("unit-1");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("Test login quick-fill buttons populate credentials for all 4 roles when enabled", async ({ page }) => {
    await mockHealthRoutes(page);
    await page.goto("/");

    const demoBox = page.locator(".demo-accounts-box");
    await expect(demoBox).toBeVisible();
    await demoBox.locator("summary").click();

    const expectedLogins = [
      "admin@acme.com",
      "manager@acme.com",
      "tech@acme.com",
      "resident@acme.com",
      "admin@apex.com",
    ];

    for (const email of expectedLogins) {
      await page.getByTestId(`test-login-${email}`).click();
      await expect(page.locator("#email")).toHaveValue(email);
      await expect(page.locator("#password")).toHaveValue("Password123!");
    }
  });
});
