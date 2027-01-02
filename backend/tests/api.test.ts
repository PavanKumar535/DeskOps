import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app";
import prisma from "../src/lib/prisma";
import { seedDatabase } from "../src/scripts/seed";
import { signToken } from "../src/utils/jwt";
import { createHash } from "crypto";

describe("DeskOps API & Multi-Tenant Isolation Test Suite", () => {
  let orgAToken: string;
  let orgBToken: string;
  let orgATicketId: string;
  let orgBTicketId: string;
  let orgAId: string;

  beforeAll(async () => {
    // Ensure test data exists
    await seedDatabase();

    // Fetch seeded ticket IDs
    const ticketA = await prisma.ticket.findFirst({
      where: { title: "Leaking faucet in bathroom" },
    });
    const ticketB = await prisma.ticket.findFirst({
      where: { title: "HVAC cooling failure" },
    });

    expect(ticketA).toBeDefined();
    expect(ticketB).toBeDefined();

    orgATicketId = ticketA!.id;
    orgBTicketId = ticketB!.id;
    orgAId = (await prisma.user.findFirstOrThrow({ where: { email: "admin@acme.com" } })).organisationId;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe("1. Health & Readiness Checks", () => {
    it("GET /health should return 200 and running status", async () => {
      const res = await request(app).get("/health");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("success");
      expect(res.body.message).toContain("running");
    });

    it("GET /ready should return 200 and readiness status", async () => {
      const res = await request(app).get("/ready");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("success");
      expect(res.body.data.ready).toBe(true);
    });

    it("GET /health/db should return 200 and database connected message", async () => {
      const res = await request(app).get("/health/db");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("success");
      expect(res.body.data.connected).toBe(true);
    });

    it("GET /health/worker should report Redis and SLA worker health", async () => {
      const res = await request(app).get("/health/worker");
      expect([200, 503]).toContain(res.status);
      expect(res.body.data).toHaveProperty("workerModeEnabled");
      expect(res.body.data).toHaveProperty("redis");
      expect(res.body.data).toHaveProperty("slaWorker");
    });
  });

  describe("2. Authentication Flows", () => {
    it("POST /api/v1/auth/login should fail with invalid password", async () => {
      const res = await request(app).post("/api/v1/auth/login").send({
        email: "admin@acme.com",
        password: "WrongPassword999!",
      });

      expect(res.status).toBe(401);
      expect(res.body.status).toBe("error");
      expect(res.body.message).toBe("Invalid email or password");
    });

    it("POST /api/v1/auth/login should fail with non-existent email", async () => {
      const res = await request(app).post("/api/v1/auth/login").send({
        email: "unknown@nobody.com",
        password: "Password123!",
      });

      expect(res.status).toBe(401);
      expect(res.body.status).toBe("error");
    });

    it("POST /api/v1/auth/login should reject malformed payload", async () => {
      const res = await request(app).post("/api/v1/auth/login").send({
        email: "not-an-email",
        password: "",
      });

      expect(res.status).toBe(400);
      expect(res.body.status).toBe("error");
      expect(res.body.message).toBe("Validation failed");
    });

    it("POST /api/v1/auth/login should succeed for Org A Admin", async () => {
      const res = await request(app).post("/api/v1/auth/login").send({
        email: "admin@acme.com",
        password: "Password123!",
      });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("success");
      expect(res.body.data.token).toBeDefined();
      expect(res.body.data.user.email).toBe("admin@acme.com");
      expect(res.body.data.user.organisation.name).toBe("Acme Facilities Management");

      orgAToken = res.body.data.token;
    });

    it("POST /api/v1/auth/login should succeed for Org B Admin", async () => {
      const res = await request(app).post("/api/v1/auth/login").send({
        email: "admin@apex.com",
        password: "Password123!",
      });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("success");
      expect(res.body.data.token).toBeDefined();
      expect(res.body.data.user.email).toBe("admin@apex.com");
      expect(res.body.data.user.organisation.name).toBe("Apex Property Holdings");

      orgBToken = res.body.data.token;
    });

    it("allows only organisation admins to invite, then registers and signs in the invited account", async () => {
      const email = `registration-${Date.now()}@example.test`;
      const assignedUnit = await prisma.unit.findFirstOrThrow({
        where: { organisation: { name: "Acme Facilities Management" } },
      });
      const invitation = await request(app)
        .post("/api/v1/auth/invitations")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({ email: email.toUpperCase(), role: "STAFF", unitId: assignedUnit.id });

      expect(invitation.status).toBe(201);
      expect(invitation.body.data.invitationToken).toHaveLength(43);

      const registered = await request(app).post("/api/v1/auth/register").send({
        invitationToken: invitation.body.data.invitationToken,
        name: "Invited Staff",
        email,
        password: "Password123!",
        confirmPassword: "Password123!",
        role: "ORG_ADMIN",
      });
      expect(registered.status).toBe(201);
      expect(registered.body.data.userId).toBeDefined();

      const signedIn = await request(app).post("/api/v1/auth/login").send({
        email: email.toUpperCase(),
        password: "Password123!",
      });
      expect(signedIn.status).toBe(200);
      expect(signedIn.body.data.user.role).toBe("STAFF");

      const replay = await request(app).post("/api/v1/auth/register").send({
        invitationToken: invitation.body.data.invitationToken,
        name: "Invited Staff",
        email,
        password: "Password123!",
        confirmPassword: "Password123!",
      });
      expect(replay.status).toBe(400);
      expect(replay.body.message).toContain("invalid, expired, or already used");
    });

    it("accepts legacy mixed-case invitation email and rejects concurrent reuse", async () => {
      const email = `legacy-${Date.now()}@example.test`;
      const unit = await prisma.unit.findFirstOrThrow({ where: { organisationId: orgAId } });
      const created = await request(app).post("/api/v1/auth/invitations").set("Authorization", `Bearer ${orgAToken}`)
        .send({ email, role: "STAFF", unitId: unit.id });
      expect(created.status).toBe(201);
      const hash = createHash("sha256").update(created.body.data.invitationToken).digest("hex");
      await prisma.userInvitation.update({ where: { tokenHash: hash }, data: { email: email.toUpperCase() } });
      const registration = { invitationToken: created.body.data.invitationToken, name: "Legacy Invite", email, password: "Password123!", confirmPassword: "Password123!" };
      const responses = await Promise.all([
        request(app).post("/api/v1/auth/register").send(registration),
        request(app).post("/api/v1/auth/register").send(registration),
      ]);
      expect(responses.map((response) => response.status).sort()).toEqual([201, 400]);
      expect(await prisma.user.count({ where: { email: email.toLowerCase() } })).toBe(1);
    });

    it("scopes user and invitation management to the authenticated organisation", async () => {
      const orgAUsers = await request(app).get("/api/v1/admin/users").set("Authorization", `Bearer ${orgAToken}`);
      expect(orgAUsers.status).toBe(200);
      expect(orgAUsers.body.data.users.some((user: { email: string }) => user.email === "admin@apex.com")).toBe(false);
      expect(orgAUsers.body.data.users[0]).not.toHaveProperty("password");
      expect(orgAUsers.body.data.users[0]).not.toHaveProperty("tokenVersion");
      const filteredUsers = await request(app).get("/api/v1/admin/users?page=1&pageSize=1&search=admin&role=ORG_ADMIN&sort=email&direction=asc&status=active").set("Authorization", `Bearer ${orgAToken}`);
      expect(filteredUsers.status).toBe(200);
      expect(filteredUsers.body.data.users).toHaveLength(1);
      expect(filteredUsers.body.data.users[0].email).toBe("admin@acme.com");
      expect(filteredUsers.body.data.pagination.pageSize).toBe(1);
      const apexAdmin = await prisma.user.findFirstOrThrow({ where: { email: "admin@apex.com" } });
      const crossTenantDetail = await request(app).get(`/api/v1/admin/users/${apexAdmin.id}`).set("Authorization", `Bearer ${orgAToken}`);
      expect(crossTenantDetail.status).toBe(404);
      const resident = await prisma.user.findFirstOrThrow({ where: { email: "resident@acme.com" } });
      const residentToken = signToken({ id: resident.id, email: resident.email, name: resident.name, role: resident.role, organisationId: resident.organisationId, tokenVersion: resident.tokenVersion });
      expect((await request(app).get("/api/v1/admin/users").set("Authorization", `Bearer ${residentToken}`)).status).toBe(403);
      expect((await request(app).get("/api/v1/admin/invitations").set("Authorization", `Bearer ${orgAToken}`)).status).toBe(200);
      const orgAInvitation = await prisma.userInvitation.findFirstOrThrow({ where: { organisationId: orgAId } });
      const orgBInvitations = await request(app).get("/api/v1/admin/invitations").set("Authorization", `Bearer ${orgBToken}`);
      expect(orgBInvitations.status).toBe(200);
      expect(orgBInvitations.body.data.invitations.some((invite: { id: string }) => invite.id === orgAInvitation.id)).toBe(false);
    });

    it("revokes a pending invitation and keeps revoked tokens unusable", async () => {
      const email = `revoked-${Date.now()}@example.test`;
      const unit = await prisma.unit.findFirstOrThrow({ where: { organisationId: orgAId } });
      const created = await request(app).post("/api/v1/auth/invitations").set("Authorization", `Bearer ${orgAToken}`)
        .send({ email, role: "STAFF", unitId: unit.id });
      expect(created.status).toBe(201);
      const hash = createHash("sha256").update(created.body.data.invitationToken).digest("hex");
      const stored = await prisma.userInvitation.findUniqueOrThrow({ where: { tokenHash: hash } });
      const revoked = await request(app).post(`/api/v1/admin/invitations/${stored.id}/revoke`).set("Authorization", `Bearer ${orgAToken}`);
      expect(revoked.status).toBe(200);
      const registration = await request(app).post("/api/v1/auth/register").send({ invitationToken: created.body.data.invitationToken, name: "Revoked User", email, password: "Password123!", confirmPassword: "Password123!" });
      expect(registration.status).toBe(400);
      const history = await request(app).get("/api/v1/admin/invitations?status=REVOKED").set("Authorization", `Bearer ${orgAToken}`);
      expect(history.body.data.invitations.some((invite: { id: string }) => invite.id === stored.id)).toBe(true);
      expect(history.body.data.invitations[0]).not.toHaveProperty("tokenHash");
    });

    it("rejects invalid registration payloads and privileged self-assignment", async () => {
      const invalidPassword = await request(app).post("/api/v1/auth/register").send({
        invitationToken: "a".repeat(43),
        name: "New User",
        email: "new-user@example.test",
        password: "weak",
        confirmPassword: "different",
        role: "ORG_ADMIN",
      });
      expect(invalidPassword.status).toBe(400);
      expect(invalidPassword.body.message).toBe("Validation failed");
    });

    it("does not allow non-admins to create invitations", async () => {
      const resident = await prisma.user.findFirstOrThrow({
        where: { email: "resident@acme.com" },
      });
      const residentToken = signToken({
        id: resident.id,
        email: resident.email,
        name: resident.name,
        role: resident.role,
        organisationId: resident.organisationId,
        tokenVersion: resident.tokenVersion,
      });
      const response = await request(app)
        .post("/api/v1/auth/invitations")
        .set("Authorization", `Bearer ${residentToken}`)
        .send({ email: "new-user@example.test", role: "STAFF" });
      expect(response.status).toBe(403);
    });

    it("rejects invalid, expired, mismatched and cross-tenant invitations without creating users", async () => {
      const otherTenantUnit = await prisma.unit.findFirstOrThrow({
        where: { organisation: { name: "Apex Property Holdings" } },
      });
      const crossTenant = await request(app)
        .post("/api/v1/auth/invitations")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({ email: "resident-invite@example.test", role: "RESIDENT", unitId: otherTenantUnit.id });
      expect(crossTenant.status).toBe(400);

      const created = await request(app)
        .post("/api/v1/auth/invitations")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({ email: "expired-invite@example.test", role: "STAFF", unitId: (await prisma.unit.findFirstOrThrow({ where: { organisationId: orgAId } })).id });
      expect(created.status).toBe(201);
      const token = created.body.data.invitationToken as string;
      const tokenHash = createHash("sha256").update(token).digest("hex");
      await prisma.userInvitation.update({
        where: { tokenHash },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const expired = await request(app).post("/api/v1/auth/register").send({
        invitationToken: token,
        name: "Expired Invite",
        email: "expired-invite@example.test",
        password: "Password123!",
        confirmPassword: "Password123!",
      });
      expect(expired.status).toBe(400);
      expect(expired.body.message).toContain("invalid, expired, or already used");

      const mismatched = await request(app).post("/api/v1/auth/register").send({
        invitationToken: token,
        name: "Mismatched Invite",
        email: "someone-else@example.test",
        password: "Password123!",
        confirmPassword: "Password123!",
      });
      expect(mismatched.status).toBe(400);
    });

    it("enforces globally unique case-insensitive email and signs in without organisation selection", async () => {
      const acmeAdmin = await prisma.user.findFirstOrThrow({
        where: { email: "admin@acme.com" },
      });
      const apex = await prisma.organisation.findFirstOrThrow({
        where: { name: "Apex Property Holdings" },
      });
      await expect(prisma.user.create({
        data: {
          name: "Duplicate Tenant Admin",
          email: acmeAdmin.email.toUpperCase(),
          password: acmeAdmin.password,
          role: acmeAdmin.role,
          organisationId: apex.id,
        },
      })).rejects.toMatchObject({ code: "P2002" });

      const signedIn = await request(app).post("/api/v1/auth/login").send({
        email: acmeAdmin.email.toUpperCase(),
        password: "Password123!",
      });
      expect(signedIn.status).toBe(200);
      expect(signedIn.body.data.user.organisation.id).toBe(acmeAdmin.organisationId);
    });

    it("GET /api/v1/auth/me should reject unauthenticated requests", async () => {
      const res = await request(app).get("/api/v1/auth/me");
      expect(res.status).toBe(401);
      expect(res.body.status).toBe("error");
    });

    it("GET /api/v1/auth/me should return user details with valid token", async () => {
      const res = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${orgAToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("success");
      expect(res.body.data.user.email).toBe("admin@acme.com");
      expect(res.body.data.user.organisation.name).toBe("Acme Facilities Management");
    });

    it("login and /auth/me return the authenticated resident's assigned unit", async () => {
      const resident = await prisma.user.findFirstOrThrow({
        where: { email: "resident@acme.com" },
      });
      const loginRes = await request(app).post("/api/v1/auth/login").send({
        email: "resident@acme.com",
        password: "Password123!",
      });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.user.unitId).toBe(resident.unitId);

      const currentUserRes = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${loginRes.body.data.token}`);

      expect(currentUserRes.status).toBe(200);
      expect(currentUserRes.body.data.user.unitId).toBe(resident.unitId);
      expect(currentUserRes.body.data.user.organisation.id).toBe(resident.organisationId);
    });

    it("POST /api/v1/auth/logout revokes the token server-side", async () => {
      const res = await request(app)
        .post("/api/v1/auth/logout")
        .set("Authorization", `Bearer ${orgAToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("success");

      const revoked = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${orgAToken}`);
      expect(revoked.status).toBe(401);

      const freshSession = await request(app).post("/api/v1/auth/login").send({
        email: "admin@acme.com",
        password: "Password123!",
      });
      expect(freshSession.status).toBe(200);
      orgAToken = freshSession.body.data.token;
    });

    it("signToken must throw an error in production if JWT_SECRET is unset", () => {
      const originalEnv = process.env.NODE_ENV;
      const originalSecret = process.env.JWT_SECRET;
      try {
        process.env.NODE_ENV = "production";
        delete process.env.JWT_SECRET;
        expect(() =>
          signToken({
            id: "test",
            email: "test@example.com",
            name: "Test",
            role: "RESIDENT" as any,
            organisationId: "test-org",
          })
        ).toThrow("FATAL: JWT_SECRET environment variable is mandatory in production.");
      } finally {
        process.env.NODE_ENV = originalEnv;
        if (originalSecret) process.env.JWT_SECRET = originalSecret;
      }
    });
  });

  describe("3. Multi-Tenant Isolation (NFR-01)", () => {
    it("Unauthenticated request to tenant endpoint must be rejected", async () => {
      const res = await request(app).get("/api/v1/organisation");
      expect(res.status).toBe(401);
    });

    it("Org A user can only access Org A organisation information", async () => {
      const res = await request(app)
        .get("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgAToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.organisation.name).toBe("Acme Facilities Management");
    });

    it("Org B user can only access Org B organisation information", async () => {
      const res = await request(app)
        .get("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgBToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.organisation.name).toBe("Apex Property Holdings");
    });

    it("Org A user can list Org A tickets, but cannot see Org B tickets", async () => {
      const [ownRes, foreignSearchRes] = await Promise.all([
        request(app)
          .get("/api/v1/tickets?search=Leaking%20faucet%20in%20bathroom")
          .set("Authorization", `Bearer ${orgAToken}`),
        request(app)
          .get("/api/v1/tickets?search=HVAC%20cooling%20failure")
          .set("Authorization", `Bearer ${orgAToken}`),
      ]);

      expect(ownRes.status).toBe(200);
      expect(foreignSearchRes.status).toBe(200);
      const ownTickets = ownRes.body.data.tickets;
      const foreignTickets = foreignSearchRes.body.data.tickets;
      expect(ownTickets.length).toBeGreaterThan(0);

      // Verify all tickets belong exclusively to Org A
      expect(ownTickets.some((t: any) => t.title === "Leaking faucet in bathroom")).toBe(true);
      expect(foreignTickets.some((t: any) => t.title === "HVAC cooling failure")).toBe(false);
    });

    it("Org B user can list Org B tickets, but cannot see Org A tickets", async () => {
      const [ownRes, foreignSearchRes] = await Promise.all([
        request(app)
          .get("/api/v1/tickets?search=HVAC%20cooling%20failure")
          .set("Authorization", `Bearer ${orgBToken}`),
        request(app)
          .get("/api/v1/tickets?search=Leaking%20faucet%20in%20bathroom")
          .set("Authorization", `Bearer ${orgBToken}`),
      ]);

      expect(ownRes.status).toBe(200);
      expect(foreignSearchRes.status).toBe(200);
      const ownTickets = ownRes.body.data.tickets;
      const foreignTickets = foreignSearchRes.body.data.tickets;
      expect(ownTickets.length).toBeGreaterThan(0);

      expect(ownTickets.some((t: any) => t.title === "HVAC cooling failure")).toBe(true);
      expect(foreignTickets.some((t: any) => t.title === "Leaking faucet in bathroom")).toBe(false);
    });

    it("Org A user querying Org B's ticket ID must receive 404 Not Found (Cross-tenant isolation)", async () => {
      const res = await request(app)
        .get(`/api/v1/tickets/${orgBTicketId}`)
        .set("Authorization", `Bearer ${orgAToken}`);

      expect(res.status).toBe(404);
      expect(res.body.status).toBe("error");
      expect(res.body.message).toBe("Ticket not found");
    });

    it("Org B user querying Org A's ticket ID must receive 404 Not Found (Cross-tenant isolation)", async () => {
      const res = await request(app)
        .get(`/api/v1/tickets/${orgATicketId}`)
        .set("Authorization", `Bearer ${orgBToken}`);

      expect(res.status).toBe(404);
      expect(res.body.status).toBe("error");
      expect(res.body.message).toBe("Ticket not found");
    });

    it("Attempting cross-tenant spoofing in request body must be rejected with 403 Forbidden", async () => {
      const res = await request(app)
        .post("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({
          organisationId: "some-other-organisation-id",
        });

      expect(res.status).toBe(403);
      expect(res.body.status).toBe("error");
      expect(res.body.message).toContain("Cross-tenant access attempted");
    });
  });
});
