import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app";
import prisma from "../src/lib/prisma";
import { seedDatabase } from "../src/scripts/seed";
import { hashPassword } from "../src/utils/password";
import { TicketPriority, TicketStatus, UserRole } from "../src/generated/prisma/enums";

describe("Team Round-Robin & Least-Loaded Assignment API Integration Suite", () => {
  let orgAAdminToken: string;
  let orgAManagerToken: string;
  let orgAResidentToken: string;
  let orgATechToken: string;
  let orgBAdminToken: string;

  let orgAId: string;
  let orgBId: string;
  let orgAProp1Id: string;
  let orgAProp2Id: string;
  let orgAUnit1Id: string;
  let orgAUnit2Id: string;
  let orgAAdminId: string;
  let orgAResidentId: string;

  let tech1Id: string;
  let tech2Id: string;
  let tech3Id: string;
  let inactiveTechId: string;
  let unavailableTechId: string;
  let orgBTechId: string;

  let teamAlphaId: string;
  let teamBetaId: string;
  let emptyTeamId: string;
  let orgBTeamId: string;

  beforeAll(async () => {
    await seedDatabase();

    const [adminRes, managerRes, residentRes, techRes, orgBAdminRes] =
      await Promise.all([
        request(app)
          .post("/api/v1/auth/login")
          .send({ email: "admin@acme.com", password: "Password123!" }),
        request(app)
          .post("/api/v1/auth/login")
          .send({ email: "manager@acme.com", password: "Password123!" }),
        request(app)
          .post("/api/v1/auth/login")
          .send({ email: "resident@acme.com", password: "Password123!" }),
        request(app)
          .post("/api/v1/auth/login")
          .send({ email: "tech@acme.com", password: "Password123!" }),
        request(app)
          .post("/api/v1/auth/login")
          .send({ email: "admin@apex.com", password: "Password123!" }),
      ]);

    orgAAdminToken = adminRes.body.data.token;
    orgAManagerToken = managerRes.body.data.token;
    orgAResidentToken = residentRes.body.data.token;
    orgATechToken = techRes.body.data.token;
    orgBAdminToken = orgBAdminRes.body.data.token;

    const prop1 = await prisma.property.findFirstOrThrow({ where: { name: "Acme Tower" } });
    const prop2 = await prisma.property.findFirstOrThrow({ where: { name: "Acme Plaza" } });
    const unit1 = await prisma.unit.findFirstOrThrow({ where: { propertyId: prop1.id } });
    const unit2 = await prisma.unit.findFirstOrThrow({ where: { propertyId: prop2.id } });
    const adminA = await prisma.user.findFirstOrThrow({ where: { email: "admin@acme.com" } });
    const residentA = await prisma.user.findFirstOrThrow({ where: { email: "resident@acme.com" } });
    const orgBTech = await prisma.user.findFirstOrThrow({ where: { email: "tech@apex.com" } });

    orgAId = prop1.organisationId;
    orgBId = orgBTech.organisationId;
    orgAProp1Id = prop1.id;
    orgAProp2Id = prop2.id;
    orgAUnit1Id = unit1.id;
    orgAUnit2Id = unit2.id;
    orgAAdminId = adminA.id;
    orgAResidentId = residentA.id;
    orgBTechId = orgBTech.id;

    const passwordHash = await hashPassword("Password123!");
    const suffix = Date.now();

    const [t1, t2, t3, tInactive, tUnavailable] = await Promise.all([
      prisma.user.create({
        data: {
          name: "RR Tech 1",
          email: `rr-tech1-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
          isActive: true,
          isAvailable: true,
        },
      }),
      prisma.user.create({
        data: {
          name: "RR Tech 2",
          email: `rr-tech2-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
          isActive: true,
          isAvailable: true,
        },
      }),
      prisma.user.create({
        data: {
          name: "RR Tech 3",
          email: `rr-tech3-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
          isActive: true,
          isAvailable: true,
        },
      }),
      prisma.user.create({
        data: {
          name: "Inactive Tech",
          email: `inactive-tech-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
          isActive: false,
          isAvailable: true,
        },
      }),
      prisma.user.create({
        data: {
          name: "Unavailable Tech",
          email: `unavailable-tech-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
          isActive: true,
          isAvailable: false,
        },
      }),
    ]);

    tech1Id = t1.id;
    tech2Id = t2.id;
    tech3Id = t3.id;
    inactiveTechId = tInactive.id;
    unavailableTechId = tUnavailable.id;

    // Create teams via API
    const alphaRes = await request(app)
      .post("/api/v1/teams")
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ name: `Alpha Team ${suffix}`, defaultStrategy: "ROUND_ROBIN" });
    expect(alphaRes.status).toBe(201);
    teamAlphaId = alphaRes.body.data.team.id;

    const betaRes = await request(app)
      .post("/api/v1/teams")
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ name: `Beta Team ${suffix}`, defaultStrategy: "LEAST_LOADED" });
    expect(betaRes.status).toBe(201);
    teamBetaId = betaRes.body.data.team.id;

    const emptyRes = await request(app)
      .post("/api/v1/teams")
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ name: `Empty Team ${suffix}`, defaultStrategy: "ROUND_ROBIN" });
    expect(emptyRes.status).toBe(201);
    emptyTeamId = emptyRes.body.data.team.id;

    const orgBTeamRes = await request(app)
      .post("/api/v1/teams")
      .set("Authorization", `Bearer ${orgBAdminToken}`)
      .send({ name: `Apex Team ${suffix}`, defaultStrategy: "ROUND_ROBIN" });
    expect(orgBTeamRes.status).toBe(201);
    orgBTeamId = orgBTeamRes.body.data.team.id;

    // Add members sequentially to guarantee deterministic createdAt order
    for (const tid of [tech1Id, tech2Id, tech3Id, inactiveTechId, unavailableTechId]) {
      const memberRes = await request(app)
        .post(`/api/v1/teams/${teamAlphaId}/members`)
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({ technicianId: tid });
      expect(memberRes.status).toBe(201);
    }

    // Beta team gets tech3 (outside Alpha-only checks for cross-team tests)
    await request(app)
      .post(`/api/v1/teams/${teamBetaId}/members`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ technicianId: tech3Id });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("rotates round-robin assignments fairly across active/available technicians and excludes inactive/unavailable ones", async () => {
    const assignedIds: string[] = [];

    for (let i = 0; i < 4; i++) {
      const res = await request(app)
        .post("/api/v1/tickets")
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({
          title: `RR Rotation Ticket ${i + 1}`,
          description: "Testing round-robin rotation across team members.",
          priority: "MEDIUM",
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          teamId: teamAlphaId,
          assignmentStrategy: "ROUND_ROBIN",
        });

      expect(res.status).toBe(201);
      expect(res.body.data.ticket.status).toBe("ASSIGNED");
      expect(res.body.data.ticket.teamId).toBe(teamAlphaId);
      assignedIds.push(res.body.data.ticket.assignedToId);
    }

    expect(assignedIds).toEqual([tech1Id, tech2Id, tech3Id, tech1Id]);
    expect(assignedIds).not.toContain(inactiveTechId);
    expect(assignedIds).not.toContain(unavailableTechId);
  });

  it("selects least-loaded technician, excludes RESOLVED/CLOSED tickets, and applies deterministic tie-breaking", async () => {
    const passwordHash = await hashPassword("Password123!");
    const suffix = Date.now();

    const [ll1, ll2, ll3] = await Promise.all([
      prisma.user.create({
        data: {
          name: "LL Tech 1",
          email: `ll1-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
        },
      }),
      prisma.user.create({
        data: {
          name: "LL Tech 2",
          email: `ll2-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
        },
      }),
      prisma.user.create({
        data: {
          name: "LL Tech 3",
          email: `ll3-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
        },
      }),
    ]);

    const teamRes = await request(app)
      .post("/api/v1/teams")
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ name: `Least Loaded Team ${suffix}`, defaultStrategy: "LEAST_LOADED" });
    expect(teamRes.status).toBe(201);
    const llTeamId = teamRes.body.data.team.id as string;

    for (const id of [ll1.id, ll2.id, ll3.id]) {
      await request(app)
        .post(`/api/v1/teams/${llTeamId}/members`)
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({ technicianId: id });
    }

    // Give ll1 2 active tickets; ll2 1 active + 5 RESOLVED/CLOSED tickets; ll3 1 active ticket
    await prisma.ticket.createMany({
      data: [
        {
          title: "LL1 active 1",
          description: "Active ticket",
          status: TicketStatus.ASSIGNED,
          priority: TicketPriority.MEDIUM,
          organisationId: orgAId,
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          createdById: orgAResidentId,
          assignedToId: ll1.id,
          teamId: llTeamId,
        },
        {
          title: "LL1 active 2",
          description: "Active ticket",
          status: TicketStatus.IN_PROGRESS,
          priority: TicketPriority.MEDIUM,
          organisationId: orgAId,
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          createdById: orgAResidentId,
          assignedToId: ll1.id,
          teamId: llTeamId,
        },
        {
          title: "LL2 active 1",
          description: "Active ticket",
          status: TicketStatus.ON_HOLD,
          priority: TicketPriority.MEDIUM,
          organisationId: orgAId,
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          createdById: orgAResidentId,
          assignedToId: ll2.id,
          teamId: llTeamId,
        },
        {
          title: "LL2 resolved 1",
          description: "Resolved ticket excluded from load",
          status: TicketStatus.RESOLVED,
          priority: TicketPriority.MEDIUM,
          organisationId: orgAId,
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          createdById: orgAResidentId,
          assignedToId: ll2.id,
          teamId: llTeamId,
        },
        {
          title: "LL2 closed 1",
          description: "Closed ticket excluded from load",
          status: TicketStatus.CLOSED,
          priority: TicketPriority.MEDIUM,
          organisationId: orgAId,
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          createdById: orgAResidentId,
          assignedToId: ll2.id,
          teamId: llTeamId,
        },
        {
          title: "LL3 active 1",
          description: "Active ticket",
          status: TicketStatus.ASSIGNED,
          priority: TicketPriority.MEDIUM,
          organisationId: orgAId,
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          createdById: orgAResidentId,
          assignedToId: ll3.id,
          teamId: llTeamId,
        },
      ],
    });

    // ll2 and ll3 tie at 1 active ticket; ll2 joined before ll3 -> tie-breaker selects ll2
    const firstTriaged = await prisma.ticket.create({
      data: {
        title: "LL assign 1",
        description: "Assign via least-loaded",
        status: TicketStatus.TRIAGED,
        priority: TicketPriority.HIGH,
        organisationId: orgAId,
        propertyId: orgAProp1Id,
        unitId: orgAUnit1Id,
        createdById: orgAResidentId,
        teamId: llTeamId,
      },
    });

    const assign1 = await request(app)
      .post(`/api/v1/tickets/${firstTriaged.id}/assign`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ strategy: "LEAST_LOADED" });

    expect(assign1.status).toBe(200);
    expect(assign1.body.data.ticket.assignedToId).toBe(ll2.id);

    // Now ll2 has 2, ll1 has 2, ll3 has 1 -> next least-loaded must pick ll3
    const secondTriaged = await prisma.ticket.create({
      data: {
        title: "LL assign 2",
        description: "Assign via least-loaded",
        status: TicketStatus.TRIAGED,
        priority: TicketPriority.HIGH,
        organisationId: orgAId,
        propertyId: orgAProp1Id,
        unitId: orgAUnit1Id,
        createdById: orgAResidentId,
        teamId: llTeamId,
      },
    });

    const assign2 = await request(app)
      .post(`/api/v1/tickets/${secondTriaged.id}/assign`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ strategy: "LEAST_LOADED" });

    expect(assign2.status).toBe(200);
    expect(assign2.body.data.ticket.assignedToId).toBe(ll3.id);

    // Verify audit log and ticket event were recorded
    const events = await prisma.ticketEvent.findMany({
      where: { ticketId: secondTriaged.id, eventType: "TICKET_ASSIGNED" },
    });
    expect(events).toHaveLength(1);
    const auditLogs = await prisma.auditLog.findMany({
      where: { entityId: secondTriaged.id, action: "TICKET_ASSIGNED" },
    });
    expect(auditLogs).toHaveLength(1);
  });

  it("blocks cross-team, cross-tenant, missing-technician, and unauthorized assignments while preserving manual assignment", async () => {
    const ticketInAlpha = await prisma.ticket.create({
      data: {
        title: "Cross-team & manual test ticket",
        description: "Ticket belonging to Alpha team",
        status: TicketStatus.TRIAGED,
        priority: TicketPriority.MEDIUM,
        organisationId: orgAId,
        propertyId: orgAProp1Id,
        unitId: orgAUnit1Id,
        createdById: orgAResidentId,
        teamId: teamAlphaId,
      },
    });

    // Cross-team: try switching to Beta team
    const crossTeamRes = await request(app)
      .post(`/api/v1/tickets/${ticketInAlpha.id}/assign`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ teamId: teamBetaId, strategy: "ROUND_ROBIN" });
    expect(crossTeamRes.status).toBe(400);

    // Cross-team manual: tech from outside Alpha (seeded tech@acme.com is not in Alpha)
    const seededTech = await prisma.user.findFirstOrThrow({ where: { email: "tech@acme.com" } });
    const nonMemberManual = await request(app)
      .post(`/api/v1/tickets/${ticketInAlpha.id}/assign`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ technicianId: seededTech.id });
    expect(nonMemberManual.status).toBe(400);

    // Cross-tenant: Org A tries assigning Org B team or Org B technician
    const crossTenantTeam = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({
        title: "Cross-tenant team attempt",
        description: "Should reject Org B teamId",
        priority: "MEDIUM",
        propertyId: orgAProp1Id,
        unitId: orgAUnit1Id,
        teamId: orgBTeamId,
        assignmentStrategy: "ROUND_ROBIN",
      });
    expect(crossTenantTeam.status).toBe(404);

    const crossTenantTech = await request(app)
      .post(`/api/v1/tickets/${ticketInAlpha.id}/assign`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ technicianId: orgBTechId });
    expect(crossTenantTech.status).toBe(404);

    // Missing eligible technicians in emptyTeamId
    const emptyTeamRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({
        title: "Empty team attempt",
        description: "Should return 409 when no eligible technicians exist",
        priority: "MEDIUM",
        propertyId: orgAProp1Id,
        unitId: orgAUnit1Id,
        teamId: emptyTeamId,
        assignmentStrategy: "ROUND_ROBIN",
      });
    expect(emptyTeamRes.status).toBe(409);

    // Permission restrictions: Resident & Technician cannot assign or create teams
    const residentAssign = await request(app)
      .post(`/api/v1/tickets/${ticketInAlpha.id}/assign`)
      .set("Authorization", `Bearer ${orgAResidentToken}`)
      .send({ strategy: "ROUND_ROBIN" });
    expect(residentAssign.status).toBe(403);

    const techAssign = await request(app)
      .post(`/api/v1/tickets/${ticketInAlpha.id}/assign`)
      .set("Authorization", `Bearer ${orgATechToken}`)
      .send({ strategy: "ROUND_ROBIN" });
    expect(techAssign.status).toBe(403);

    const managerCreateTeam = await request(app)
      .post("/api/v1/teams")
      .set("Authorization", `Bearer ${orgAManagerToken}`)
      .send({ name: "Unauthorized Team" });
    expect(managerCreateTeam.status).toBe(403);

    // Store Manager cannot assign another store's ticket (FR-1.08)
    const store2Ticket = await prisma.ticket.create({
      data: {
        title: "Store 2 ticket for assign check",
        description: "Store 1 manager cannot assign this",
        status: TicketStatus.TRIAGED,
        priority: TicketPriority.MEDIUM,
        organisationId: orgAId,
        propertyId: orgAProp2Id,
        unitId: orgAUnit2Id,
        createdById: orgAResidentId,
        teamId: teamAlphaId,
      },
    });
    const crossStoreAssign = await request(app)
      .post(`/api/v1/tickets/${store2Ticket.id}/assign`)
      .set("Authorization", `Bearer ${orgAManagerToken}`)
      .send({ strategy: "ROUND_ROBIN" });
    expect(crossStoreAssign.status).toBe(404);

    // Manual assignment still works for valid team member
    const manualRes = await request(app)
      .post(`/api/v1/tickets/${ticketInAlpha.id}/assign`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ technicianId: tech2Id });
    expect(manualRes.status).toBe(200);
    expect(manualRes.body.data.ticket.status).toBe("ASSIGNED");
    expect(manualRes.body.data.ticket.assignedToId).toBe(tech2Id);
  });

  it("handles simultaneous round-robin and least-loaded ticket creation safely without race conditions", async () => {
    const passwordHash = await hashPassword("Password123!");
    const suffix = Date.now();

    const [c1, c2, c3] = await Promise.all([
      prisma.user.create({
        data: {
          name: "Concurrent Tech 1",
          email: `conc1-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
        },
      }),
      prisma.user.create({
        data: {
          name: "Concurrent Tech 2",
          email: `conc2-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
        },
      }),
      prisma.user.create({
        data: {
          name: "Concurrent Tech 3",
          email: `conc3-${suffix}@acme.com`,
          password: passwordHash,
          role: UserRole.TECHNICIAN,
          organisationId: orgAId,
        },
      }),
    ]);

    const rrTeamRes = await request(app)
      .post("/api/v1/teams")
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ name: `Concurrent RR Team ${suffix}`, defaultStrategy: "ROUND_ROBIN" });
    const rrTeamId = rrTeamRes.body.data.team.id as string;

    const llTeamRes = await request(app)
      .post("/api/v1/teams")
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ name: `Concurrent LL Team ${suffix}`, defaultStrategy: "LEAST_LOADED" });
    const llTeamId = llTeamRes.body.data.team.id as string;

    for (const id of [c1.id, c2.id, c3.id]) {
      await request(app)
        .post(`/api/v1/teams/${rrTeamId}/members`)
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({ technicianId: id });
      await request(app)
        .post(`/api/v1/teams/${llTeamId}/members`)
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({ technicianId: id });
    }

    // 6 simultaneous round-robin ticket creations across 3 technicians -> exactly 2 each
    const rrResponses = await Promise.all(
      Array.from({ length: 6 }).map((_, idx) =>
        request(app)
          .post("/api/v1/tickets")
          .set("Authorization", `Bearer ${orgAAdminToken}`)
          .send({
            title: `Concurrent RR ${idx}`,
            description: "Simultaneous round-robin creation test",
            priority: "MEDIUM",
            propertyId: orgAProp1Id,
            unitId: orgAUnit1Id,
            teamId: rrTeamId,
            assignmentStrategy: "ROUND_ROBIN",
          })
      )
    );

    expect(rrResponses.every((r) => r.status === 201)).toBe(true);
    const rrCounts = new Map<string, number>();
    for (const r of rrResponses) {
      const id = r.body.data.ticket.assignedToId as string;
      rrCounts.set(id, (rrCounts.get(id) ?? 0) + 1);
    }
    expect(rrCounts.get(c1.id)).toBe(2);
    expect(rrCounts.get(c2.id)).toBe(2);
    expect(rrCounts.get(c3.id)).toBe(2);

    // 3 simultaneous least-loaded creations across 3 equal-load technicians -> 1 each
    const llResponses = await Promise.all(
      Array.from({ length: 3 }).map((_, idx) =>
        request(app)
          .post("/api/v1/tickets")
          .set("Authorization", `Bearer ${orgAAdminToken}`)
          .send({
            title: `Concurrent LL ${idx}`,
            description: "Simultaneous least-loaded creation test",
            priority: "MEDIUM",
            propertyId: orgAProp1Id,
            unitId: orgAUnit1Id,
            teamId: llTeamId,
            assignmentStrategy: "LEAST_LOADED",
          })
      )
    );

    expect(llResponses.every((r) => r.status === 201)).toBe(true);
    const llAssigned = new Set(llResponses.map((r) => r.body.data.ticket.assignedToId));
    expect(llAssigned.size).toBe(3);
  });
});
