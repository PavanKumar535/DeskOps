import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app";
import prisma from "../src/lib/prisma";
import { checkRedisHealth } from "../src/lib/redis";
import { seedDatabase } from "../src/scripts/seed";
import { buildSlaJobId, closeSlaQueue, slaQueue } from "../src/queues/sla.queue";
import { scheduleTicketSlaJobs } from "../src/services/sla.service";
import { startSlaWorker, stopSlaWorker } from "../src/workers/sla.worker";
import { TicketPriority, TicketStatus } from "../src/generated/prisma/enums";

describe("SLA API, Lifecycle & BullMQ Integration Suite", () => {
  let orgAAdminToken: string;
  let orgAManagerToken: string;
  let orgAResidentToken: string;
  let orgBAdminToken: string;

  let orgAProp1Id: string;
  let orgAProp2Id: string;
  let orgAUnit1Id: string;
  let orgAUnit2Id: string;
  let orgAAdminId: string;
  let orgATechId: string;
  let orgAId: string;

  let redisAvailable = false;

  beforeAll(async () => {
    await seedDatabase();

    const [adminRes, managerRes, residentRes, orgBAdminRes] = await Promise.all([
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
        .send({ email: "admin@apex.com", password: "Password123!" }),
    ]);

    orgAAdminToken = adminRes.body.data.token;
    orgAManagerToken = managerRes.body.data.token;
    orgAResidentToken = residentRes.body.data.token;
    orgBAdminToken = orgBAdminRes.body.data.token;

    const prop1 = await prisma.property.findFirstOrThrow({ where: { name: "Acme Tower" } });
    const prop2 = await prisma.property.findFirstOrThrow({ where: { name: "Acme Plaza" } });
    const unit1 = await prisma.unit.findFirstOrThrow({ where: { propertyId: prop1.id } });
    const unit2 = await prisma.unit.findFirstOrThrow({ where: { propertyId: prop2.id } });
    const admin = await prisma.user.findFirstOrThrow({ where: { email: "admin@acme.com" } });
    const tech = await prisma.user.findFirstOrThrow({ where: { email: "tech@acme.com" } });

    orgAProp1Id = prop1.id;
    orgAProp2Id = prop2.id;
    orgAUnit1Id = unit1.id;
    orgAUnit2Id = unit2.id;
    orgAAdminId = admin.id;
    orgATechId = tech.id;
    orgAId = prop1.organisationId;

    const redisHealth = await checkRedisHealth(1500);
    redisAvailable = redisHealth.connected;
    if (redisAvailable) {
      startSlaWorker();
    }
  });

  afterAll(async () => {
    await stopSlaWorker();
    await closeSlaQueue();
    await prisma.$disconnect();
  });

  it("initializes SLA start time, deadline, and slaVersion on ticket creation", async () => {
    const res = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${orgAResidentToken}`)
      .send({
        title: "SLA initialization check",
        description: "Checking SLA start and deadline fields on creation.",
        priority: "URGENT",
        category: "Plumbing",
        propertyId: orgAProp1Id,
        unitId: orgAUnit1Id,
      });

    expect(res.status).toBe(201);
    const ticket = res.body.data.ticket;
    expect(ticket.slaStartedAt).toBeTruthy();
    expect(ticket.slaDeadline).toBeTruthy();
    expect(ticket.slaVersion).toBe(1);
  });

  it("updates SLA deadline via PATCH /api/v1/tickets/:id/sla and enforces tenant and store isolation", async () => {
    const createRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({
        title: "Store 2 SLA isolation test",
        description: "Ticket in Acme Plaza for testing SLA endpoint permissions.",
        priority: "HIGH",
        category: "Electrical",
        propertyId: orgAProp2Id,
        unitId: orgAUnit2Id,
      });

    expect(createRes.status).toBe(201);
    const ticketId = createRes.body.data.ticket.id as string;
    const newDeadline = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    // Cross-tenant Admin must be rejected with 404
    const crossTenantRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/sla`)
      .set("Authorization", `Bearer ${orgBAdminToken}`)
      .send({ slaDeadline: newDeadline });
    expect(crossTenantRes.status).toBe(404);

    // Store 1 STAFF must not see/update Store 2 ticket (FR-1.08)
    const crossStoreRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/sla`)
      .set("Authorization", `Bearer ${orgAManagerToken}`)
      .send({ slaDeadline: newDeadline });
    expect(crossStoreRes.status).toBe(404);

    // Resident cannot update SLA
    const residentRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/sla`)
      .set("Authorization", `Bearer ${orgAResidentToken}`)
      .send({ slaDeadline: newDeadline });
    expect(residentRes.status).toBe(403);

    // Org Admin updates SLA successfully
    const updateRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/sla`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ slaDeadline: newDeadline });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.ticket.slaVersion).toBe(2);
    expect(new Date(updateRes.body.data.ticket.slaDeadline).toISOString()).toBe(newDeadline);
  });

  it("executes delayed 75% warning and 100% escalation jobs in live Redis/BullMQ when Redis is available", async () => {
    if (!redisAvailable) {
      return;
    }

    const start = new Date();
    const deadline = new Date(start.getTime() + 1600); // 75% = 1200ms, 100% = 1600ms

    const ticket = await prisma.ticket.create({
      data: {
        title: "Live BullMQ SLA delayed execution test",
        description: "Verifies real Redis/BullMQ delayed warning and escalation execution.",
        priority: TicketPriority.URGENT,
        status: TicketStatus.IN_PROGRESS,
        organisationId: orgAId,
        propertyId: orgAProp1Id,
        unitId: orgAUnit1Id,
        createdById: orgAAdminId,
        assignedToId: orgATechId,
        slaStartedAt: start,
        slaDeadline: deadline,
        slaVersion: 1,
      },
    });

    const scheduled = await scheduleTicketSlaJobs(ticket, { now: start });
    expect(scheduled.warningScheduled).toBe(true);
    expect(scheduled.escalationScheduled).toBe(true);

    // Verify jobs are stored in BullMQ
    const warnJob = await slaQueue.getJob(buildSlaJobId("warning", orgAId, ticket.id, 1));
    const escJob = await slaQueue.getJob(buildSlaJobId("escalation", orgAId, ticket.id, 1));
    expect(warnJob).toBeTruthy();
    expect(escJob).toBeTruthy();

    // Poll up to 6s for delayed jobs to execute in the worker
    let updated = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    const waitUntil = Date.now() + 6000;
    while ((!updated.slaWarningSentAt || !updated.slaEscalatedAt) && Date.now() < waitUntil) {
      await new Promise((r) => setTimeout(r, 250));
      updated = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    }

    expect(updated.slaWarningSentAt).not.toBeNull();
    expect(updated.slaEscalatedAt).not.toBeNull();

    const events = await prisma.ticketEvent.findMany({
      where: { ticketId: ticket.id, organisationId: orgAId },
    });
    const eventTypes = events.map((e) => e.eventType);
    expect(eventTypes).toContain("SLA_WARNING_75");
    expect(eventTypes).toContain("SLA_ESCALATED_100");
  });

  it("reschedules and cancels SLA versions across triage, ON_HOLD, resume, resolve, close, reopen, and concurrent updates", async () => {
    const createRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${orgAResidentToken}`)
      .send({
        title: "Lifecycle SLA rescheduling check",
        description: "End-to-end SLA version and deadline lifecycle test.",
        priority: "MEDIUM",
        category: "Plumbing",
        propertyId: orgAProp1Id,
        unitId: orgAUnit1Id,
      });

    expect(createRes.status).toBe(201);
    const ticketId = createRes.body.data.ticket.id as string;
    const initialDeadline = new Date(createRes.body.data.ticket.slaDeadline).getTime();

    // Triage with priority change -> MEDIUM (24h) to URGENT (4h)
    const triageRes = await request(app)
      .post(`/api/v1/tickets/${ticketId}/triage`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ priority: "URGENT", category: "Electrical" });

    expect(triageRes.status).toBe(200);
    expect(triageRes.body.data.ticket.slaVersion).toBe(2);
    expect(new Date(triageRes.body.data.ticket.slaDeadline).getTime()).toBeLessThan(initialDeadline);

    // Assign and move to IN_PROGRESS (non-SLA updates should preserve slaVersion = 2)
    const assignRes = await request(app)
      .post(`/api/v1/tickets/${ticketId}/assign`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ technicianId: orgATechId });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.data.ticket.slaVersion).toBe(2);

    const startRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/status`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ status: "IN_PROGRESS" });
    expect(startRes.status).toBe(200);
    expect(startRes.body.data.ticket.slaVersion).toBe(2);

    // Concurrent SLA deadline update vs ON_HOLD pause -> exactly one succeeds and one conflicts
    const customDeadline = new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString();
    const [slaUpdateRes, holdRes] = await Promise.all([
      request(app)
        .patch(`/api/v1/tickets/${ticketId}/sla`)
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({ slaDeadline: customDeadline }),
      request(app)
        .patch(`/api/v1/tickets/${ticketId}/status`)
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({ status: "ON_HOLD" }),
    ]);

    const statuses = [slaUpdateRes.status, holdRes.status].sort();
    expect(statuses).toEqual([200, 409]);

    const afterRace = await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(afterRace.slaVersion).toBe(3);

    // Ensure ticket is ON_HOLD, then resume
    if (afterRace.status !== TicketStatus.ON_HOLD) {
      const pauseRes = await request(app)
        .patch(`/api/v1/tickets/${ticketId}/status`)
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({ status: "ON_HOLD" });
      expect(pauseRes.status).toBe(200);
      expect(pauseRes.body.data.ticket.slaPausedAt).not.toBeNull();
    }

    const beforeResume = await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    const resumeRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/status`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ status: "IN_PROGRESS" });
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.data.ticket.slaPausedAt).toBeNull();
    expect(resumeRes.body.data.ticket.slaVersion).toBe(beforeResume.slaVersion + 1);
    expect(resumeRes.body.data.ticket.slaStatus).toBe("RUNNING");
    expect(resumeRes.body.data.ticket.slaRemainingMs).toBeGreaterThan(0);
    expect(new Date(resumeRes.body.data.ticket.slaDeadline).getTime()).toBeGreaterThan(
      new Date(resumeRes.body.data.ticket.slaCalculatedAt).getTime(),
    );
    expect(new Date(resumeRes.body.data.ticket.slaDeadline).getTime()).toBeGreaterThanOrEqual(
      beforeResume.slaDeadline!.getTime()
    );

    const refreshedRes = await request(app)
      .get(`/api/v1/tickets/${ticketId}`)
      .set("Authorization", `Bearer ${orgAAdminToken}`);
    expect(refreshedRes.status).toBe(200);
    expect(refreshedRes.body.data.ticket.slaRemainingMs).toBeGreaterThan(0);

    const repeatedHoldRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/status`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ status: "ON_HOLD" });
    expect(repeatedHoldRes.status).toBe(200);
    expect(repeatedHoldRes.body.data.ticket.slaPausedAt).not.toBeNull();
    expect(repeatedHoldRes.body.data.ticket.slaStatus).toBe("PAUSED");
    expect(repeatedHoldRes.body.data.ticket.slaRemainingMs).toBeGreaterThan(0);
    expect(repeatedHoldRes.body.data.ticket.slaVersion).toBe(beforeResume.slaVersion + 2);
    expect(repeatedHoldRes.body.data.ticket.slaCalculatedAt).toMatch(/Z$/);

    const pausedRefreshRes = await request(app)
      .get(`/api/v1/tickets/${ticketId}`)
      .set("Authorization", `Bearer ${orgAAdminToken}`);
    expect(pausedRefreshRes.status).toBe(200);
    expect(pausedRefreshRes.body.data.ticket.slaStatus).toBe("PAUSED");
    expect(pausedRefreshRes.body.data.ticket.slaRemainingMs).toBe(
      repeatedHoldRes.body.data.ticket.slaRemainingMs,
    );

    const repeatedResumeRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/status`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ status: "IN_PROGRESS" });
    expect(repeatedResumeRes.status).toBe(200);
    expect(repeatedResumeRes.body.data.ticket.slaPausedAt).toBeNull();
    expect(repeatedResumeRes.body.data.ticket.slaVersion).toBe(beforeResume.slaVersion + 3);

    // Resolve and close
    const activeBeforeResolve = await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    const resolveRes = await request(app)
      .post(`/api/v1/tickets/${ticketId}/resolve`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ resolutionNotes: "Fixed" });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.data.ticket.slaVersion).toBe(activeBeforeResolve.slaVersion + 1);

    const closeRes = await request(app)
      .post(`/api/v1/tickets/${ticketId}/close`)
      .set("Authorization", `Bearer ${orgAAdminToken}`);
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.data.ticket.slaVersion).toBe(activeBeforeResolve.slaVersion + 2);

    // Reopen -> fresh SLA schedule
    const reopenRes = await request(app)
      .post(`/api/v1/tickets/${ticketId}/reopen`)
      .set("Authorization", `Bearer ${orgAResidentToken}`)
      .send({ reason: "Reopened for verification" });
    expect(reopenRes.status).toBe(200);
    expect(reopenRes.body.data.ticket.status).toBe("TRIAGED");
    expect(reopenRes.body.data.ticket.slaVersion).toBe(activeBeforeResolve.slaVersion + 3);
    expect(reopenRes.body.data.ticket.slaDeadline).toBeTruthy();

    if (redisAvailable) {
      const activeWarn = await slaQueue.getJob(
        buildSlaJobId("warning", orgAId, ticketId, reopenRes.body.data.ticket.slaVersion)
      );
      const staleWarn = await slaQueue.getJob(
        buildSlaJobId("warning", orgAId, ticketId, 1)
      );
      expect(activeWarn).toBeTruthy();
      expect(staleWarn).toBeFalsy();
    }
  });
});
