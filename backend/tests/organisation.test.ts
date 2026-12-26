import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app";
import prisma from "../src/lib/prisma";
import { seedDatabase } from "../src/scripts/seed";
import { signToken } from "../src/utils/jwt";
import {
  buildOrganisationCodeCandidate,
  generateUniqueOrganisationCode,
  provisionOrganisation,
} from "../src/services/organisation.service";
import { provisionOrganisationSchema } from "../src/schemas/organisation.schema";
import { runProvisionCli } from "../src/scripts/provision-organisation";
import { UserRole } from "../src/generated/prisma/enums";

describe("DeskOps Phase 1 – Organisation Management Suite", () => {
  let orgAId: string;
  let orgBId: string;
  let orgAToken: string;
  let orgBToken: string;
  let residentToken: string;
  let staffToken: string;
  let techToken: string;

  beforeAll(async () => {
    await seedDatabase();

    const [adminA, adminB, resident, staff, tech] = await Promise.all([
      prisma.user.findFirstOrThrow({ where: { email: "admin@acme.com" } }),
      prisma.user.findFirstOrThrow({ where: { email: "admin@apex.com" } }),
      prisma.user.findFirstOrThrow({ where: { email: "resident@acme.com" } }),
      prisma.user.findFirstOrThrow({ where: { email: "manager@acme.com" } }),
      prisma.user.findFirstOrThrow({ where: { email: "tech@acme.com" } }),
    ]);

    orgAId = adminA.organisationId;
    orgBId = adminB.organisationId;

    orgAToken = signToken({
      id: adminA.id,
      email: adminA.email,
      name: adminA.name,
      role: adminA.role,
      organisationId: adminA.organisationId,
      tokenVersion: adminA.tokenVersion,
    });
    orgBToken = signToken({
      id: adminB.id,
      email: adminB.email,
      name: adminB.name,
      role: adminB.role,
      organisationId: adminB.organisationId,
      tokenVersion: adminB.tokenVersion,
    });
    residentToken = signToken({
      id: resident.id,
      email: resident.email,
      name: resident.name,
      role: resident.role,
      organisationId: resident.organisationId,
      tokenVersion: resident.tokenVersion,
    });
    staffToken = signToken({
      id: staff.id,
      email: staff.email,
      name: staff.name,
      role: staff.role,
      organisationId: staff.organisationId,
      tokenVersion: staff.tokenVersion,
    });
    techToken = signToken({
      id: tech.id,
      email: tech.email,
      name: tech.name,
      role: tech.role,
      organisationId: tech.organisationId,
      tokenVersion: tech.tokenVersion,
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe("1. Organisation Provisioning & Unique Organisation Code", () => {
    it("generates formatted unique organisation codes and handles collisions safely", async () => {
      const candidate = buildOrganisationCodeCandidate("Meridian Global Corp");
      expect(candidate).toMatch(/^ORG-MERI-[0-9A-F]{4}$/);

      const fallbackCandidate = buildOrganisationCodeCandidate("!!!");
      expect(fallbackCandidate).toMatch(/^ORG-ORG-[0-9A-F]{4}$/);

      const uniqueCode = await generateUniqueOrganisationCode("Meridian Corp");
      expect(uniqueCode).toMatch(/^ORG-MERI-[0-9A-F]{4,6}$/);
    });

    it("provisions a new organisation atomically with UUID, unique code, initial ORG_ADMIN, property, and audit log", async () => {
      const ts = Date.now();
      const adminEmail = `org-admin-${ts}@provisioned.test`;
      const inviteEmail = `invited-staff-${ts}@provisioned.test`;

      const provisioned = await provisionOrganisation({
        name: "Northstar Facilities Group",
        description: "Enterprise facilities operations",
        contactEmail: "contact@northstar.test",
        contactPhone: "+1 (312) 555-0199",
        address: "500 W Madison St, Chicago, IL",
        website: "https://northstar.test",
        timezone: "America/Chicago",
        initialProperty: {
          name: "Northstar HQ",
          address: "500 W Madison St",
          unitNumber: "1200",
        },
        initialAdmin: {
          name: "Nora Northstar",
          email: adminEmail,
          password: "StrongPassword123!",
        },
        initialInvitation: {
          email: inviteEmail,
          role: "STAFF",
        },
      });

      expect(provisioned.organisation.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      );
      expect(provisioned.organisation.code).toMatch(/^ORG-NORT-[0-9A-F]{4,6}$/);
      expect(provisioned.organisation.name).toBe("Northstar Facilities Group");
      expect(provisioned.organisation.timezone).toBe("America/Chicago");
      expect(provisioned.organisation.counts).toEqual({
        users: 1,
        properties: 1,
        units: 1,
        tickets: 0,
        teams: 0,
      });

      expect(provisioned.initialAdmin?.role).toBe(UserRole.ORG_ADMIN);
      expect(provisioned.initialInvitation?.invitationToken).toHaveLength(43);

      // Provisioned admin can authenticate via existing login endpoint
      const loginRes = await request(app).post("/api/v1/auth/login").send({
        email: adminEmail,
        password: "StrongPassword123!",
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.user.organisation.id).toBe(provisioned.organisation.id);
      expect(loginRes.body.data.user.role).toBe("ORG_ADMIN");

      // Provisioned invitation works via existing registration endpoint
      const registerRes = await request(app).post("/api/v1/auth/register").send({
        invitationToken: provisioned.initialInvitation!.invitationToken,
        name: "Sam Staff",
        email: inviteEmail,
        password: "StrongPassword123!",
        confirmPassword: "StrongPassword123!",
      });
      expect(registerRes.status).toBe(201);

      const staffLogin = await request(app).post("/api/v1/auth/login").send({
        email: inviteEmail,
        password: "StrongPassword123!",
      });
      expect(staffLogin.status).toBe(200);
      expect(staffLogin.body.data.user.organisation.id).toBe(provisioned.organisation.id);
      expect(staffLogin.body.data.user.role).toBe("STAFF");

      const auditLog = await prisma.auditLog.findFirst({
        where: {
          organisationId: provisioned.organisation.id,
          action: "ORGANISATION_PROVISIONED",
          entityId: provisioned.organisation.id,
        },
      });
      expect(auditLog).not.toBeNull();
    });

    it("enforces unique organisation codes at the database and service level while allowing duplicate display names", async () => {
      const customCode = `ORG-CUST-${Date.now().toString().slice(-6)}`;
      const first = await provisionOrganisation({
        name: "Shared Display Name Co",
        code: customCode,
        timezone: "UTC",
      });
      expect(first.organisation.code).toBe(customCode);

      // Duplicate custom code is rejected with 409
      await expect(
        provisionOrganisation({
          name: "Another Company",
          code: customCode,
          timezone: "UTC",
        })
      ).rejects.toMatchObject({ statusCode: 409 });

      // Same display name with auto-generated unique code succeeds
      const second = await provisionOrganisation({
        name: "Shared Display Name Co",
        timezone: "UTC",
      });
      expect(second.organisation.id).not.toBe(first.organisation.id);
      expect(second.organisation.code).not.toBe(first.organisation.code);
      expect(second.organisation.name).toBe("Shared Display Name Co");
    });

    it("rejects invalid provisioning payloads and supports the operational CLI script", async () => {
      const invalid = provisionOrganisationSchema.safeParse({
        name: "X",
        contactEmail: "not-an-email",
        website: "ftp://invalid.test",
        timezone: "Mars/Olympus",
      });
      expect(invalid.success).toBe(false);

      const cliEmail = `cli-admin-${Date.now()}@cli.test`;
      await expect(
        runProvisionCli([
          "--name",
          "CLI Provisioned Org",
          "--timezone",
          "Asia/Kolkata",
          "--admin-name",
          "CLI Admin",
          "--admin-email",
          cliEmail,
          "--admin-password",
          "CliStrongPass123!",
        ])
      ).resolves.toBeUndefined();

      const createdUser = await prisma.user.findUnique({
        where: { email: cliEmail },
        include: { organisation: true },
      });
      expect(createdUser).not.toBeNull();
      expect(createdUser?.role).toBe(UserRole.ORG_ADMIN);
      expect(createdUser?.organisation.name).toBe("CLI Provisioned Org");
      expect(createdUser?.organisation.timezone).toBe("Asia/Kolkata");
      expect(createdUser?.organisation.code).toMatch(/^ORG-CLIP-/);
    });

    it("preserves existing seeded organisations with valid unique codes", async () => {
      const [orgA, orgB] = await Promise.all([
        prisma.organisation.findUniqueOrThrow({ where: { id: orgAId } }),
        prisma.organisation.findUniqueOrThrow({ where: { id: orgBId } }),
      ]);
      expect(orgA.code).toBeTruthy();
      expect(orgB.code).toBeTruthy();
      expect(orgA.code).not.toBe(orgB.code);
    });
  });

  describe("2. Viewing Organisation Details & Linked Counts", () => {
    it("rejects unauthenticated requests to GET /api/v1/organisation", async () => {
      const res = await request(app).get("/api/v1/organisation");
      expect(res.status).toBe(401);
    });

    it("allows all authenticated roles in the organisation to view profile and accurate linked counts", async () => {
      const [expectedUsers, expectedProps, expectedUnits, expectedTickets, expectedTeams] =
        await Promise.all([
          prisma.user.count({ where: { organisationId: orgAId } }),
          prisma.property.count({ where: { organisationId: orgAId } }),
          prisma.unit.count({ where: { organisationId: orgAId } }),
          prisma.ticket.count({ where: { organisationId: orgAId } }),
          prisma.team.count({ where: { organisationId: orgAId } }),
        ]);

      for (const token of [orgAToken, residentToken, staffToken, techToken]) {
        const res = await request(app)
          .get("/api/v1/organisation")
          .set("Authorization", `Bearer ${token}`);

        expect(res.status).toBe(200);
        const org = res.body.data.organisation;
        expect(org.id).toBe(orgAId);
        expect(org.code).toBeTruthy();
        expect(org.name).toBe("Acme Facilities Management");
        expect(org).toHaveProperty("description");
        expect(org).toHaveProperty("contactEmail");
        expect(org).toHaveProperty("contactPhone");
        expect(org).toHaveProperty("address");
        expect(org).toHaveProperty("website");
        expect(org).toHaveProperty("timezone");
        expect(org.counts).toEqual({
          users: expectedUsers,
          properties: expectedProps,
          units: expectedUnits,
          tickets: expectedTickets,
          teams: expectedTeams,
        });
      }
    });

    it("never exposes another organisation's profile or counts", async () => {
      const resB = await request(app)
        .get("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgBToken}`);

      expect(resB.status).toBe(200);
      expect(resB.body.data.organisation.id).toBe(orgBId);
      expect(resB.body.data.organisation.id).not.toBe(orgAId);
      expect(resB.body.data.organisation.name).toBe("Apex Property Holdings");
    });
  });

  describe("3. Updating Organisation Details, RBAC & Audit Logging", () => {
    it("allows ORG_ADMIN to update profile fields, persists in PostgreSQL, and writes AuditLog", async () => {
      const original = await prisma.organisation.findUniqueOrThrow({ where: { id: orgAId } });

      try {
        const patchRes = await request(app)
          .patch("/api/v1/organisation")
          .set("Authorization", `Bearer ${orgAToken}`)
          .send({
            name: "Acme Facilities Global",
            description: "Global commercial facilities desk",
            contactEmail: "GLOBAL@ACME.COM",
            contactPhone: "+1 (415) 555-0190",
            address: "200 Market St, San Francisco, CA",
            website: "https://global.acme.example.com",
            timezone: "Asia/Kolkata",
          });

        expect(patchRes.status).toBe(200);
        expect(patchRes.body.data.organisation.id).toBe(orgAId);
        expect(patchRes.body.data.organisation.code).toBe(original.code);
        expect(patchRes.body.data.organisation.name).toBe("Acme Facilities Global");
        expect(patchRes.body.data.organisation.contactEmail).toBe("global@acme.com");
        expect(patchRes.body.data.organisation.timezone).toBe("Asia/Kolkata");

        const persisted = await prisma.organisation.findUniqueOrThrow({ where: { id: orgAId } });
        expect(persisted.name).toBe("Acme Facilities Global");
        expect(persisted.code).toBe(original.code);
        expect(persisted.timezone).toBe("Asia/Kolkata");

        const audit = await prisma.auditLog.findFirst({
          where: {
            organisationId: orgAId,
            action: "ORGANISATION_UPDATED",
            entityType: "Organisation",
            entityId: orgAId,
          },
          orderBy: { createdAt: "desc" },
        });
        expect(audit).not.toBeNull();
        expect(audit?.newValues).toMatchObject({
          name: "Acme Facilities Global",
          timezone: "Asia/Kolkata",
        });
      } finally {
        // Restore original name so sibling test suites querying "Acme Facilities Management" stay deterministic
        await prisma.organisation.update({
          where: { id: orgAId },
          data: {
            name: original.name,
            description: original.description,
            contactEmail: original.contactEmail,
            contactPhone: original.contactPhone,
            address: original.address,
            website: original.website,
            timezone: original.timezone,
          },
        });
      }
    });

    it("rejects PATCH /api/v1/organisation for RESIDENT, STAFF, and TECHNICIAN with 403", async () => {
      for (const token of [residentToken, staffToken, techToken]) {
        const res = await request(app)
          .patch("/api/v1/organisation")
          .set("Authorization", `Bearer ${token}`)
          .send({ name: "Unauthorized Rename" });

        expect(res.status).toBe(403);
      }
    });

    it("rejects invalid profile payloads and attempts to modify id, code, or organisationId", async () => {
      const invalidEmail = await request(app)
        .patch("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({ contactEmail: "invalid-email" });
      expect(invalidEmail.status).toBe(400);

      const invalidTimezone = await request(app)
        .patch("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({ timezone: "Not/A_Real_Zone" });
      expect(invalidTimezone.status).toBe(400);

      const invalidWebsite = await request(app)
        .patch("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({ website: "javascript:alert(1)" });
      expect(invalidWebsite.status).toBe(400);

      const tamperId = await request(app)
        .patch("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({ id: orgBId, name: "Tampered" });
      expect(tamperId.status).toBe(400);

      const tamperCode = await request(app)
        .patch("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({ code: "ORG-HACK-9999" });
      expect(tamperCode.status).toBe(400);

      const tamperOrgId = await request(app)
        .patch("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({ organisationId: orgAId, name: "Tampered" });
      expect(tamperOrgId.status).toBe(400);
    });
  });

  describe("4. Tenant Isolation & Existing Relationship Preservation", () => {
    it("prevents Org A from updating Org B and blocks spoofed tenant identifiers", async () => {
      const orgBBefore = await prisma.organisation.findUniqueOrThrow({ where: { id: orgBId } });

      const spoofBody = await request(app)
        .patch("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgAToken}`)
        .send({ organisationId: orgBId, name: "Cross Tenant Hijack" });
      expect(spoofBody.status).toBe(403);

      const spoofHeader = await request(app)
        .patch("/api/v1/organisation")
        .set("Authorization", `Bearer ${orgAToken}`)
        .set("x-organisation-id", orgBId)
        .send({ name: "Cross Tenant Hijack" });
      expect(spoofHeader.status).toBe(403);

      const spoofQuery = await request(app)
        .get(`/api/v1/organisation?organisationId=${orgBId}`)
        .set("Authorization", `Bearer ${orgAToken}`);
      expect(spoofQuery.status).toBe(403);

      const orgBAfter = await prisma.organisation.findUniqueOrThrow({ where: { id: orgBId } });
      expect(orgBAfter.name).toBe(orgBBefore.name);
      expect(orgBAfter.code).toBe(orgBBefore.code);
    });

    it("preserves existing user, property, unit, ticket, and team associations across organisation updates", async () => {
      const original = await prisma.organisation.findUniqueOrThrow({ where: { id: orgAId } });

      const team = await prisma.team.upsert({
        where: {
          organisationId_name: {
            organisationId: orgAId,
            name: "Org Preservation Test Team",
          },
        },
        update: {},
        create: {
          organisationId: orgAId,
          name: "Org Preservation Test Team",
          description: "Ensures team link preservation",
        },
      });

      const [beforeUsers, beforeProps, beforeUnits, beforeTickets, beforeTeams] =
        await Promise.all([
          prisma.user.count({ where: { organisationId: orgAId } }),
          prisma.property.count({ where: { organisationId: orgAId } }),
          prisma.unit.count({ where: { organisationId: orgAId } }),
          prisma.ticket.count({ where: { organisationId: orgAId } }),
          prisma.team.count({ where: { organisationId: orgAId } }),
        ]);

      try {
        const updateRes = await request(app)
          .patch("/api/v1/organisation")
          .set("Authorization", `Bearer ${orgAToken}`)
          .send({ description: "Updated without altering tenant relations" });

        expect(updateRes.status).toBe(200);
        expect(updateRes.body.data.organisation.counts).toEqual({
          users: beforeUsers,
          properties: beforeProps,
          units: beforeUnits,
          tickets: beforeTickets,
          teams: beforeTeams,
        });

        const persistedTeam = await prisma.team.findUniqueOrThrow({ where: { id: team.id } });
        expect(persistedTeam.organisationId).toBe(orgAId);
      } finally {
        await prisma.organisation.update({
          where: { id: orgAId },
          data: { description: original.description },
        });
      }
    });
  });
});
