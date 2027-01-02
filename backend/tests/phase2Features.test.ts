import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../src/app";
import prisma from "../src/lib/prisma";
import { seedDatabase } from "../src/scripts/seed";
import { TicketPriority, TicketStatus } from "../src/generated/prisma/enums";
import {
  buildOnCallIdempotencyKey,
  executeOnCallPage,
  isInQuietHours,
} from "../src/services/oncall.service";
import { issueSatisfactionSurveyForTicket } from "../src/services/survey.service";

describe("Phase 2 Features: FR-2.04 Routing, FR-2.05 Dry-Run, FR-2.07 Survey, CR-2 Urgent Paging", () => {
  let orgAAdminToken: string;
  let orgAManagerToken: string;
  let orgAResidentToken: string;
  let orgATechToken: string;
  let orgBAdminToken: string;

  let orgAId: string;
  let orgBId: string;
  let orgAProp1Id: string;
  let orgAProp1Name: string;
  let orgAUnit1Id: string;
  let orgATechId: string;
  let orgAResidentId: string;
  let orgBTeamId: string;
  let testTeamId: string;

  const createdRuleIds: string[] = [];
  const createdTicketIds: string[] = [];

  beforeAll(async () => {
    await seedDatabase();

    const [adminARes, managerARes, residentARes, techARes, adminBRes] = await Promise.all([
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

    orgAAdminToken = adminARes.body.data.token;
    orgAManagerToken = managerARes.body.data.token;
    orgAResidentToken = residentARes.body.data.token;
    orgATechToken = techARes.body.data.token;
    orgBAdminToken = adminBRes.body.data.token;

    const orgA = await prisma.organisation.findFirstOrThrow({
      where: { name: "Acme Facilities Management" },
    });
    const orgB = await prisma.organisation.findFirstOrThrow({
      where: { name: "Apex Property Holdings" },
    });
    const prop1 = await prisma.property.findFirstOrThrow({
      where: { organisationId: orgA.id, name: "Acme Tower" },
    });
    const unit1 = await prisma.unit.findFirstOrThrow({
      where: { organisationId: orgA.id, propertyId: prop1.id },
    });
    const techA = await prisma.user.findFirstOrThrow({
      where: { organisationId: orgA.id, email: "tech@acme.com" },
    });
    const residentA = await prisma.user.findFirstOrThrow({
      where: { organisationId: orgA.id, email: "resident@acme.com" },
    });

    orgAId = orgA.id;
    orgBId = orgB.id;
    orgAProp1Id = prop1.id;
    orgAProp1Name = prop1.name;
    orgAUnit1Id = unit1.id;
    orgATechId = techA.id;
    orgAResidentId = residentA.id;

    // Ensure a test team with active tech in Org A and a team in Org B
    const teamARes = await request(app)
      .post("/api/v1/teams")
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ name: `Phase2 Routing Team ${Date.now()}`, defaultStrategy: "ROUND_ROBIN" });
    testTeamId = teamARes.body.data.team.id;

    await request(app)
      .post(`/api/v1/teams/${testTeamId}/members`)
      .set("Authorization", `Bearer ${orgAAdminToken}`)
      .send({ technicianId: orgATechId });

    const teamBRes = await request(app)
      .post("/api/v1/teams")
      .set("Authorization", `Bearer ${orgBAdminToken}`)
      .send({ name: `OrgB Routing Team ${Date.now()}` });
    orgBTeamId = teamBRes.body.data.team.id;
  });

  afterAll(async () => {
    if (createdTicketIds.length > 0) {
      await prisma.onCallPage.deleteMany({ where: { ticketId: { in: createdTicketIds } } });
      await prisma.satisfactionSurvey.deleteMany({ where: { ticketId: { in: createdTicketIds } } });
      await prisma.ticketEvent.deleteMany({ where: { ticketId: { in: createdTicketIds } } });
      await prisma.ticket.deleteMany({ where: { id: { in: createdTicketIds } } });
    }
    if (createdRuleIds.length > 0) {
      await prisma.routingRule.deleteMany({ where: { id: { in: createdRuleIds } } });
    }
    if (testTeamId) {
      await prisma.teamMember.deleteMany({ where: { teamId: testTeamId } });
      await prisma.team.deleteMany({ where: { id: testTeamId } });
    }
    if (orgBTeamId) {
      await prisma.team.deleteMany({ where: { id: orgBTeamId } });
    }
    await prisma.$disconnect();
  });

  describe("FR-2.04 & FR-2.05 – JSON Routing Rules & Dry-Run Tester", () => {
    let plumbingRuleId: string;

    it("rejects invalid routing rule configurations and cross-tenant team references", async () => {
      const invalidRes = await request(app)
        .post("/api/v1/routing-rules")
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({
          name: "Broken rule",
          conditions: { all: [] },
          actions: {},
        });
      expect(invalidRes.status).toBe(400);

      const crossOrgTeamRes = await request(app)
        .post("/api/v1/routing-rules")
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({
          name: "Cross-tenant team spoof",
          conditions: {
            all: [{ field: "category", operator: "equals", value: "Plumbing" }],
          },
          actions: { assignToTeamId: orgBTeamId, assignmentStrategy: "ROUND_ROBIN" },
        });
      expect(crossOrgTeamRes.status).toBe(404);
    });

    it("enforces RBAC on routing rules and dry-run endpoints", async () => {
      const residentCreate = await request(app)
        .post("/api/v1/routing-rules")
        .set("Authorization", `Bearer ${orgAResidentToken}`)
        .send({
          name: "Unauthorized rule",
          conditions: { all: [{ field: "category", operator: "equals", value: "HVAC" }] },
          actions: { priority: "HIGH" },
        });
      expect(residentCreate.status).toBe(403);

      const techDryRun = await request(app)
        .post("/api/v1/routing-rules/dry-run")
        .set("Authorization", `Bearer ${orgATechToken}`)
        .send({ category: "Plumbing", priority: "MEDIUM" });
      expect(techDryRun.status).toBe(403);
    });

    it("creates ordered JSON routing rules, runs non-mutating dry-run, and auto-routes new tickets", async () => {
      const ruleRes = await request(app)
        .post("/api/v1/routing-rules")
        .set("Authorization", `Bearer ${orgAAdminToken}`)
        .send({
          name: "Plumbing Acme Tower -> Phase2 Team",
          priority: 1,
          enabled: true,
          conditions: {
            all: [
              { field: "category", operator: "equals", value: "Plumbing" },
              { field: "propertyName", operator: "equals", value: orgAProp1Name },
            ],
          },
          actions: {
            assignToTeamId: testTeamId,
            assignmentStrategy: "LEAST_LOADED",
            priority: "HIGH",
          },
          stopProcessing: true,
        });

      expect(ruleRes.status).toBe(201);
      plumbingRuleId = ruleRes.body.data.rule.id;
      createdRuleIds.push(plumbingRuleId);

      // Tenant isolation: Org B cannot see or update Org A's rule
      const orgBList = await request(app)
        .get("/api/v1/routing-rules")
        .set("Authorization", `Bearer ${orgBAdminToken}`);
      expect(orgBList.status).toBe(200);
      expect(orgBList.body.data.rules.some((r: any) => r.id === plumbingRuleId)).toBe(false);

      const orgBUpdate = await request(app)
        .put(`/api/v1/routing-rules/${plumbingRuleId}`)
        .set("Authorization", `Bearer ${orgBAdminToken}`)
        .send({ enabled: false });
      expect(orgBUpdate.status).toBe(404);

      // FR-2.05 Dry-run matches without creating/modifying tickets
      const beforeCount = await prisma.ticket.count({ where: { organisationId: orgAId } });
      const dryRunRes = await request(app)
        .post("/api/v1/routing-rules/dry-run")
        .set("Authorization", `Bearer ${orgAManagerToken}`)
        .send({
          category: "Plumbing",
          priority: "LOW",
          propertyId: orgAProp1Id,
        });

      expect(dryRunRes.status).toBe(200);
      expect(dryRunRes.body.data.matched).toBe(true);
      expect(dryRunRes.body.data.matchedRule.id).toBe(plumbingRuleId);
      expect(dryRunRes.body.data.resolvedTeam.id).toBe(testTeamId);
      expect(dryRunRes.body.data.proposedActions.priority).toBe("HIGH");

      const afterCount = await prisma.ticket.count({ where: { organisationId: orgAId } });
      expect(afterCount).toBe(beforeCount);

      // FR-2.04 Live ticket creation applies rule automatically
      const createRes = await request(app)
        .post("/api/v1/tickets")
        .set("Authorization", `Bearer ${orgAResidentToken}`)
        .send({
          title: "Routed plumbing leak",
          description: "Pipe dripping in Acme Tower lobby",
          category: "Plumbing",
          priority: "LOW",
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
        });

      expect(createRes.status).toBe(201);
      const created = createRes.body.data.ticket;
      createdTicketIds.push(created.id);
      expect(created.teamId).toBe(testTeamId);
      expect(created.assignedToId).toBe(orgATechId);
      expect(created.priority).toBe("HIGH");
      expect(created.status).toBe(TicketStatus.ASSIGNED);
    });
  });

  describe("FR-2.07 – Satisfaction Survey (Signed, Single-Use Token)", () => {
    it("issues a single-use signed survey on ticket resolution and prevents duplicate or invalid submissions", async () => {
      const ticket = await prisma.ticket.create({
        data: {
          title: "Survey lifecycle test ticket",
          description: "Testing signed single-use satisfaction survey",
          priority: TicketPriority.MEDIUM,
          status: TicketStatus.IN_PROGRESS,
          organisationId: orgAId,
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          createdById: orgAResidentId,
          assignedToId: orgATechId,
        },
      });
      createdTicketIds.push(ticket.id);

      const resolveRes = await request(app)
        .post(`/api/v1/tickets/${ticket.id}/resolve`)
        .set("Authorization", `Bearer ${orgATechToken}`)
        .send({ resolutionNotes: "Fixed cleanly" });

      expect(resolveRes.status).toBe(200);
      const surveyToken = resolveRes.body.data.ticket.surveyToken as string;
      expect(typeof surveyToken).toBe("string");
      expect(surveyToken.length).toBeGreaterThan(20);

      // Read survey via public signed link
      const getRes = await request(app).get(`/api/v1/surveys/${encodeURIComponent(surveyToken)}`);
      expect(getRes.status).toBe(200);
      expect(getRes.body.data.survey.ticketId).toBe(ticket.id);
      expect(getRes.body.data.survey.alreadySubmitted).toBe(false);

      // Reject out-of-range rating
      const badRating = await request(app)
        .post(`/api/v1/surveys/${encodeURIComponent(surveyToken)}`)
        .send({ rating: 6, comment: "Too high" });
      expect(badRating.status).toBe(400);

      // Reject tampered token
      const tampered = await request(app)
        .post(`/api/v1/surveys/${encodeURIComponent(surveyToken + "tamper")}`)
        .send({ rating: 5 });
      expect(tampered.status).toBe(401);

      // Submit valid rating
      const submitRes = await request(app)
        .post(`/api/v1/surveys/${encodeURIComponent(surveyToken)}`)
        .send({ rating: 5, comment: "Fast and courteous repair!" });
      expect(submitRes.status).toBe(200);
      expect(submitRes.body.data.survey.rating).toBe(5);

      // Single-use enforcement: second submission rejected with 409
      const duplicateRes = await request(app)
        .post(`/api/v1/surveys/${encodeURIComponent(surveyToken)}`)
        .send({ rating: 1, comment: "Trying to overwrite" });
      expect(duplicateRes.status).toBe(409);

      // Authenticated status endpoint enforces tenant isolation
      const orgBLookup = await request(app)
        .get(`/api/v1/tickets/${ticket.id}/survey`)
        .set("Authorization", `Bearer ${orgBAdminToken}`);
      expect(orgBLookup.status).toBe(404);

      const residentLookup = await request(app)
        .get(`/api/v1/tickets/${ticket.id}/survey`)
        .set("Authorization", `Bearer ${orgAResidentToken}`);
      expect(residentLookup.status).toBe(200);
      expect(residentLookup.body.data.survey.submitted).toBe(true);
      expect(residentLookup.body.data.survey.rating).toBe(5);

      // Re-issuing on same ticket is idempotent and does not overwrite
      const reissue = await issueSatisfactionSurveyForTicket({
        ticketId: ticket.id,
        organisationId: orgAId,
        recipientId: orgAResidentId,
      });
      expect(reissue.token).toBeNull();
    });
  });

  describe("CR-2 – Urgent Paging During Quiet Hours (22:00–07:00)", () => {
    it("accurately identifies 22:00–07:00 quiet hours in property timezone", () => {
      expect(isInQuietHours(new Date("2027-01-02T21:59:00.000Z"), "UTC")).toBe(false);
      expect(isInQuietHours(new Date("2027-01-02T22:00:00.000Z"), "UTC")).toBe(true);
      expect(isInQuietHours(new Date("2027-01-03T02:30:00.000Z"), "UTC")).toBe(true);
      expect(isInQuietHours(new Date("2027-01-03T06:59:00.000Z"), "UTC")).toBe(true);
      expect(isInQuietHours(new Date("2027-01-03T07:00:00.000Z"), "UTC")).toBe(false);
      // 17:00 UTC is 22:30 Asia/Kolkata -> quiet hours!
      expect(isInQuietHours(new Date("2027-01-02T17:00:00.000Z"), "Asia/Kolkata")).toBe(true);
    });

    it("pages on-call technician once for URGENT tickets and prevents duplicate pages on retry", async () => {
      const urgentTicket = await prisma.ticket.create({
        data: {
          title: "CR-2 Night emergency burst pipe",
          description: "Urgent water main burst at 23:15",
          priority: TicketPriority.URGENT,
          status: TicketStatus.NEW,
          organisationId: orgAId,
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          createdById: orgAResidentId,
        },
      });
      createdTicketIds.push(urgentTicket.id);

      const nonUrgentTicket = await prisma.ticket.create({
        data: {
          title: "CR-2 Non-urgent night ticket",
          description: "Low priority request at 23:15",
          priority: TicketPriority.LOW,
          status: TicketStatus.NEW,
          organisationId: orgAId,
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          createdById: orgAResidentId,
        },
      });
      createdTicketIds.push(nonUrgentTicket.id);

      const firstPage = await executeOnCallPage({
        ticketId: urgentTicket.id,
        organisationId: orgAId,
        windowTimezone: "UTC",
        raisedAtIso: "2027-01-02T23:15:00.000Z",
      });
      expect(firstPage.status).toBe("paged");
      expect(firstPage.technicianId).toBeTruthy();

      // Retry / worker restart must not create duplicate page
      const retryPage = await executeOnCallPage({
        ticketId: urgentTicket.id,
        organisationId: orgAId,
        windowTimezone: "UTC",
        raisedAtIso: "2027-01-02T23:15:00.000Z",
      });
      expect(retryPage.status).toBe("skipped");
      expect(retryPage.reason).toBe("already_paged");

      const pageCount = await prisma.onCallPage.count({
        where: { idempotencyKey: buildOnCallIdempotencyKey(orgAId, urgentTicket.id) },
      });
      expect(pageCount).toBe(1);

      // Non-urgent ticket must be skipped
      const nonUrgentResult = await executeOnCallPage({
        ticketId: nonUrgentTicket.id,
        organisationId: orgAId,
        windowTimezone: "UTC",
        raisedAtIso: "2027-01-02T23:15:00.000Z",
      });
      expect(nonUrgentResult.status).toBe("skipped");
      expect(nonUrgentResult.reason).toBe("not_urgent");

      // Cross-tenant isolation on /api/v1/on-call/pages
      const orgAPages = await request(app)
        .get("/api/v1/on-call/pages")
        .set("Authorization", `Bearer ${orgAAdminToken}`);
      expect(orgAPages.status).toBe(200);
      expect(orgAPages.body.data.pages.some((p: any) => p.ticketId === urgentTicket.id)).toBe(true);

      const orgBPages = await request(app)
        .get("/api/v1/on-call/pages")
        .set("Authorization", `Bearer ${orgBAdminToken}`);
      expect(orgBPages.status).toBe(200);
      expect(orgBPages.body.data.pages.some((p: any) => p.ticketId === urgentTicket.id)).toBe(false);
    });
  });
});
