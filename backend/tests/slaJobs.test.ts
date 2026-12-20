import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Job } from "bullmq";
import { TicketPriority, TicketStatus, UserRole } from "../src/generated/prisma/enums";

const {
  ticketFindUniqueMock,
  ticketFindFirstMock,
  ticketFindUniqueOrThrowMock,
  ticketUpdateManyMock,
  ticketCreateMock,
  ticketEventCreateMock,
  auditLogCreateMock,
  propertyFindFirstMock,
  unitFindFirstMock,
  userFindUniqueMock,
  emitTicketChangedMock,
  queueAddMock,
  queueGetJobMock,
  queueCloseMock,
  txMock,
} = vi.hoisted(() => {
  const ticketFindUniqueMock = vi.fn();
  const ticketFindFirstMock = vi.fn();
  const ticketFindUniqueOrThrowMock = vi.fn();
  const ticketUpdateManyMock = vi.fn();
  const ticketCreateMock = vi.fn();
  const ticketEventCreateMock = vi.fn();
  const auditLogCreateMock = vi.fn();
  const propertyFindFirstMock = vi.fn();
  const unitFindFirstMock = vi.fn();
  const userFindUniqueMock = vi.fn();

  const txMock = {
    ticket: {
      findUnique: ticketFindUniqueMock,
      findFirst: ticketFindFirstMock,
      findUniqueOrThrow: ticketFindUniqueOrThrowMock,
      updateMany: ticketUpdateManyMock,
      create: ticketCreateMock,
    },
    ticketEvent: {
      create: ticketEventCreateMock,
    },
    auditLog: {
      create: auditLogCreateMock,
    },
    property: {
      findFirst: propertyFindFirstMock,
    },
    unit: {
      findFirst: unitFindFirstMock,
    },
    user: {
      findUnique: userFindUniqueMock,
    },
  };

  return {
    ticketFindUniqueMock,
    ticketFindFirstMock,
    ticketFindUniqueOrThrowMock,
    ticketUpdateManyMock,
    ticketCreateMock,
    ticketEventCreateMock,
    auditLogCreateMock,
    propertyFindFirstMock,
    unitFindFirstMock,
    userFindUniqueMock,
    emitTicketChangedMock: vi.fn(),
    queueAddMock: vi.fn(),
    queueGetJobMock: vi.fn(),
    queueCloseMock: vi.fn(),
    txMock,
  };
});

vi.mock("../src/lib/prisma", () => ({
  default: {
    ...txMock,
    $transaction: vi.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
  },
}));

vi.mock("../src/socket", () => ({
  emitTicketChanged: emitTicketChangedMock,
}));

vi.mock("../src/queues/sla.queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/queues/sla.queue")>();
  return {
    ...actual,
    slaQueue: {
      add: queueAddMock,
      getJob: queueGetJobMock,
      close: queueCloseMock,
    },
  };
});

import {
  calculateSlaThresholds,
  executeSlaJob,
  scheduleTicketSlaJobs,
  TicketSlaSnapshot,
} from "../src/services/sla.service";
import { buildSlaJobId, SlaJobData } from "../src/queues/sla.queue";
import { processSlaJob } from "../src/workers/sla.worker";
import {
  resolveTicket,
  updateTicketSlaDeadline,
  updateTicketStatus,
} from "../src/services/ticket.service";
import type { AuthenticatedUser } from "../src/types/express";

const orgAId = "11111111-1111-1111-1111-111111111111";
const orgBId = "22222222-2222-2222-2222-222222222222";
const ticketId = "33333333-3333-3333-3333-333333333333";

const adminActor: AuthenticatedUser = {
  id: "44444444-4444-4444-4444-444444444444",
  email: "admin@acme.com",
  name: "Alice Admin",
  role: UserRole.ORG_ADMIN,
  organisationId: orgAId,
};

function makeTicketSnapshot(
  overrides: Partial<TicketSlaSnapshot> = {}
): TicketSlaSnapshot {
  const slaStartedAt = new Date("2026-12-20T10:00:00.000Z");
  const slaDeadline = new Date("2026-12-20T14:00:00.000Z"); // 4 hours
  return {
    id: ticketId,
    organisationId: orgAId,
    status: TicketStatus.IN_PROGRESS,
    priority: TicketPriority.URGENT,
    mergedIntoId: null,
    slaStartedAt,
    slaDeadline,
    slaPausedAt: null,
    slaWarningSentAt: null,
    slaEscalatedAt: null,
    slaVersion: 1,
    ...overrides,
  };
}

describe("SLA BullMQ Delayed Jobs & Worker Rechecking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.REDIS_URL = "redis://localhost:6379";
    queueGetJobMock.mockResolvedValue(null);
    queueAddMock.mockResolvedValue({ id: "mock-job-id" });
    ticketUpdateManyMock.mockResolvedValue({ count: 1 });
    ticketEventCreateMock.mockResolvedValue({ id: "event-1" });
    auditLogCreateMock.mockResolvedValue({ id: "audit-1" });
  });

  describe("1. Threshold calculation and scheduling", () => {
    it("calculates exact 75% warning and 100% escalation thresholds", () => {
      const startedAt = new Date("2026-12-20T10:00:00.000Z");
      const deadline = new Date("2026-12-20T14:00:00.000Z");
      const now = new Date("2026-12-20T10:00:00.000Z");

      const result = calculateSlaThresholds(startedAt, deadline, now);

      expect(result.totalDurationMs).toBe(4 * 60 * 60 * 1000);
      expect(result.warningAt.toISOString()).toBe("2026-12-20T13:00:00.000Z");
      expect(result.escalationAt.toISOString()).toBe("2026-12-20T14:00:00.000Z");
      expect(result.warningDelayMs).toBe(3 * 60 * 60 * 1000);
      expect(result.escalationDelayMs).toBe(4 * 60 * 60 * 1000);
    });

    it("schedules delayed 75% warning and 100% escalation jobs with deterministic IDs and retry backoff", async () => {
      const ticket = makeTicketSnapshot();
      const now = new Date("2026-12-20T10:00:00.000Z");

      const res = await scheduleTicketSlaJobs(ticket, { now });

      expect(res.warningScheduled).toBe(true);
      expect(res.escalationScheduled).toBe(true);
      expect(res.warningDelayMs).toBe(3 * 60 * 60 * 1000);
      expect(res.escalationDelayMs).toBe(4 * 60 * 60 * 1000);

      const expectedWarningId = buildSlaJobId("warning", orgAId, ticketId, 1);
      const expectedEscalationId = buildSlaJobId("escalation", orgAId, ticketId, 1);
      expect(expectedWarningId).not.toContain(":");
      expect(expectedEscalationId).not.toContain(":");

      expect(queueAddMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).toHaveBeenNthCalledWith(
        1,
        "sla-warning",
        {
          type: "warning",
          ticketId,
          organisationId: orgAId,
          slaVersion: 1,
          slaDeadlineIso: ticket.slaDeadline!.toISOString(),
        },
        expect.objectContaining({
          jobId: expectedWarningId,
          delay: 3 * 60 * 60 * 1000,
          attempts: 3,
          backoff: { type: "exponential", delay: 2000 },
        })
      );
      expect(queueAddMock).toHaveBeenNthCalledWith(
        2,
        "sla-escalation",
        {
          type: "escalation",
          ticketId,
          organisationId: orgAId,
          slaVersion: 1,
          slaDeadlineIso: ticket.slaDeadline!.toISOString(),
        },
        expect.objectContaining({
          jobId: expectedEscalationId,
          delay: 4 * 60 * 60 * 1000,
          attempts: 3,
          backoff: { type: "exponential", delay: 2000 },
        })
      );
    });

    it("prevents duplicate jobs when deterministic job IDs already exist in queue", async () => {
      const ticket = makeTicketSnapshot();
      queueGetJobMock.mockResolvedValue({ remove: vi.fn() });

      const res = await scheduleTicketSlaJobs(ticket, {
        now: new Date("2026-12-20T10:00:00.000Z"),
      });

      expect(res.warningScheduled).toBe(false);
      expect(res.escalationScheduled).toBe(false);
      expect(res.deduplicatedWarning).toBe(true);
      expect(res.deduplicatedEscalation).toBe(true);
      expect(queueAddMock).not.toHaveBeenCalled();
    });
  });

  describe("2. Job execution and DB state rechecking", () => {
    it("executes 75% warning for eligible ticket, writes event/audit log, and notifies staff", async () => {
      const ticket = makeTicketSnapshot();
      ticketFindUniqueMock.mockResolvedValue(ticket);

      const jobData: SlaJobData = {
        type: "warning",
        ticketId,
        organisationId: orgAId,
        slaVersion: 1,
        slaDeadlineIso: ticket.slaDeadline!.toISOString(),
      };

      const res = await executeSlaJob(jobData);

      expect(res.status).toBe("executed");
      expect(ticketFindUniqueMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id_organisationId: { id: ticketId, organisationId: orgAId } },
        })
      );
      expect(ticketUpdateManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: ticketId,
            organisationId: orgAId,
            slaVersion: 1,
            slaWarningSentAt: null,
          }),
          data: { slaWarningSentAt: expect.any(Date) },
        })
      );
      expect(ticketEventCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            organisationId: orgAId,
            ticketId,
            eventType: "SLA_WARNING_75",
          }),
        })
      );
      expect(auditLogCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            organisationId: orgAId,
            action: "SLA_WARNING_TRIGGERED",
            entityId: ticketId,
          }),
        })
      );
      expect(emitTicketChangedMock).toHaveBeenCalledWith(
        orgAId,
        ticketId,
        "sla_warning",
        "staff"
      );
    });

    it("executes 100% escalation for eligible ticket, writes event/audit log, and notifies staff", async () => {
      const ticket = makeTicketSnapshot({
        slaWarningSentAt: new Date("2026-12-20T13:00:00.000Z"),
      });
      ticketFindUniqueMock.mockResolvedValue(ticket);

      const jobData: SlaJobData = {
        type: "escalation",
        ticketId,
        organisationId: orgAId,
        slaVersion: 1,
        slaDeadlineIso: ticket.slaDeadline!.toISOString(),
      };

      const res = await executeSlaJob(jobData);

      expect(res.status).toBe("executed");
      expect(ticketUpdateManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: ticketId,
            organisationId: orgAId,
            slaVersion: 1,
            slaEscalatedAt: null,
          }),
          data: { slaEscalatedAt: expect.any(Date) },
        })
      );
      expect(ticketEventCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            organisationId: orgAId,
            ticketId,
            eventType: "SLA_ESCALATED_100",
          }),
        })
      );
      expect(emitTicketChangedMock).toHaveBeenCalledWith(
        orgAId,
        ticketId,
        "sla_escalated",
        "staff"
      );
    });

    it("skips warning when ticket was resolved before job execution", async () => {
      const ticket = makeTicketSnapshot({ status: TicketStatus.RESOLVED });
      ticketFindUniqueMock.mockResolvedValue(ticket);

      const res = await executeSlaJob({
        type: "warning",
        ticketId,
        organisationId: orgAId,
        slaVersion: 1,
        slaDeadlineIso: ticket.slaDeadline!.toISOString(),
      });

      expect(res).toMatchObject({ status: "skipped", reason: "ticket_terminal_status" });
      expect(ticketUpdateManyMock).not.toHaveBeenCalled();
      expect(emitTicketChangedMock).not.toHaveBeenCalled();
    });

    it("skips escalation when ticket was closed before job execution", async () => {
      const ticket = makeTicketSnapshot({ status: TicketStatus.CLOSED });
      ticketFindUniqueMock.mockResolvedValue(ticket);

      const res = await executeSlaJob({
        type: "escalation",
        ticketId,
        organisationId: orgAId,
        slaVersion: 1,
        slaDeadlineIso: ticket.slaDeadline!.toISOString(),
      });

      expect(res).toMatchObject({ status: "skipped", reason: "ticket_terminal_status" });
      expect(ticketUpdateManyMock).not.toHaveBeenCalled();
      expect(emitTicketChangedMock).not.toHaveBeenCalled();
    });

    it("skips job when ticket is merged or on hold", async () => {
      const mergedTicket = makeTicketSnapshot({
        mergedIntoId: "99999999-9999-9999-9999-999999999999",
      });
      ticketFindUniqueMock.mockResolvedValueOnce(mergedTicket);

      const mergedRes = await executeSlaJob({
        type: "warning",
        ticketId,
        organisationId: orgAId,
        slaVersion: 1,
        slaDeadlineIso: mergedTicket.slaDeadline!.toISOString(),
      });
      expect(mergedRes).toMatchObject({ status: "skipped", reason: "ticket_merged" });

      const onHoldTicket = makeTicketSnapshot({
        status: TicketStatus.ON_HOLD,
        slaPausedAt: new Date("2026-12-20T11:00:00.000Z"),
      });
      ticketFindUniqueMock.mockResolvedValueOnce(onHoldTicket);

      const holdRes = await executeSlaJob({
        type: "escalation",
        ticketId,
        organisationId: orgAId,
        slaVersion: 1,
        slaDeadlineIso: onHoldTicket.slaDeadline!.toISOString(),
      });
      expect(holdRes).toMatchObject({ status: "skipped", reason: "ticket_on_hold" });
      expect(ticketUpdateManyMock).not.toHaveBeenCalled();
    });

    it("ignores outdated jobs when SLA version or deadline changed", async () => {
      const updatedTicket = makeTicketSnapshot({
        slaVersion: 2,
        slaDeadline: new Date("2026-12-20T18:00:00.000Z"),
      });
      ticketFindUniqueMock.mockResolvedValue(updatedTicket);

      const outdatedRes = await executeSlaJob({
        type: "warning",
        ticketId,
        organisationId: orgAId,
        slaVersion: 1,
        slaDeadlineIso: "2026-12-20T14:00:00.000Z",
      });

      expect(outdatedRes).toMatchObject({ status: "skipped", reason: "stale_sla_version" });
      expect(ticketUpdateManyMock).not.toHaveBeenCalled();
      expect(emitTicketChangedMock).not.toHaveBeenCalled();
    });

    it("prevents duplicate warning and escalation notifications on replay", async () => {
      const alreadyWarned = makeTicketSnapshot({
        slaWarningSentAt: new Date("2026-12-20T13:00:00.000Z"),
      });
      ticketFindUniqueMock.mockResolvedValueOnce(alreadyWarned);

      const warnReplay = await executeSlaJob({
        type: "warning",
        ticketId,
        organisationId: orgAId,
        slaVersion: 1,
        slaDeadlineIso: alreadyWarned.slaDeadline!.toISOString(),
      });
      expect(warnReplay).toMatchObject({ status: "skipped", reason: "warning_already_sent" });

      const alreadyEscalated = makeTicketSnapshot({
        slaEscalatedAt: new Date("2026-12-20T14:00:00.000Z"),
      });
      ticketFindUniqueMock.mockResolvedValueOnce(alreadyEscalated);

      const escReplay = await executeSlaJob({
        type: "escalation",
        ticketId,
        organisationId: orgAId,
        slaVersion: 1,
        slaDeadlineIso: alreadyEscalated.slaDeadline!.toISOString(),
      });
      expect(escReplay).toMatchObject({ status: "skipped", reason: "escalation_already_sent" });
      expect(ticketUpdateManyMock).not.toHaveBeenCalled();
    });

    it("enforces tenant isolation when job organisationId does not match ticket", async () => {
      ticketFindUniqueMock.mockResolvedValue(makeTicketSnapshot({ organisationId: orgAId }));

      const res = await executeSlaJob({
        type: "warning",
        ticketId,
        organisationId: orgBId,
        slaVersion: 1,
        slaDeadlineIso: "2026-12-20T14:00:00.000Z",
      });

      expect(res).toMatchObject({ status: "skipped", reason: "tenant_mismatch" });
      expect(ticketUpdateManyMock).not.toHaveBeenCalled();
    });

    it("rethrows transient processing failures so BullMQ retries safely", async () => {
      ticketFindUniqueMock.mockRejectedValue(new Error("Database connection reset"));
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const fakeJob = {
        id: buildSlaJobId("warning", orgAId, ticketId, 1),
        data: {
          type: "warning",
          ticketId,
          organisationId: orgAId,
          slaVersion: 1,
          slaDeadlineIso: "2026-12-20T14:00:00.000Z",
        },
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as unknown as Job<SlaJobData>;

      await expect(processSlaJob(fakeJob)).rejects.toThrow("Database connection reset");
      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });
  });

  describe("3. Ticket lifecycle & SLA deadline mutations", () => {
    it("cancels previous SLA jobs and schedules new version when deadline is updated", async () => {
      const existingTicket = {
        ...makeTicketSnapshot(),
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        assignedToId: null,
      };
      const newDeadline = new Date(Date.now() + 6 * 60 * 60 * 1000);
      const updatedTicket = {
        ...existingTicket,
        slaDeadline: newDeadline,
        slaVersion: 2,
      };

      const removeOldMock = vi.fn().mockResolvedValue(undefined);
      queueGetJobMock.mockImplementation(async (jobId: string) => {
        if (jobId.endsWith("_v1")) {
          return { remove: removeOldMock };
        }
        return null;
      });

      ticketFindFirstMock.mockResolvedValue(existingTicket);
      ticketFindUniqueOrThrowMock.mockResolvedValue(updatedTicket);

      const res = await updateTicketSlaDeadline(
        ticketId,
        orgAId,
        adminActor,
        newDeadline
      );

      expect(res.slaVersion).toBe(2);
      expect(removeOldMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).toHaveBeenNthCalledWith(
        1,
        "sla-warning",
        expect.objectContaining({
          slaVersion: 2,
          slaDeadlineIso: newDeadline.toISOString(),
        }),
        expect.objectContaining({
          jobId: buildSlaJobId("warning", orgAId, ticketId, 2),
        })
      );
    });

    it("cancels pending SLA jobs when ticket is resolved", async () => {
      const inProgressTicket = {
        ...makeTicketSnapshot(),
        status: TicketStatus.IN_PROGRESS,
        assignedToId: adminActor.id,
      };
      const resolvedTicket = {
        ...inProgressTicket,
        status: TicketStatus.RESOLVED,
        slaVersion: 2,
      };

      const removeOldMock = vi.fn().mockResolvedValue(undefined);
      queueGetJobMock.mockResolvedValue({ remove: removeOldMock });
      ticketFindFirstMock.mockResolvedValue(inProgressTicket);
      ticketFindUniqueOrThrowMock.mockResolvedValue(resolvedTicket);

      await resolveTicket(ticketId, orgAId, adminActor, "Fixed");

      expect(removeOldMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).not.toHaveBeenCalled();
    });

    it("pauses SLA on ON_HOLD and shifts deadline on resume to IN_PROGRESS", async () => {
      const pausedAt = new Date(Date.now() - 30 * 60 * 1000);
      const originalStart = new Date(Date.now() - 60 * 60 * 1000);
      const originalDeadline = new Date(Date.now() + 3 * 60 * 60 * 1000);

      const onHoldTicket = {
        ...makeTicketSnapshot({
          status: TicketStatus.ON_HOLD,
          slaStartedAt: originalStart,
          slaDeadline: originalDeadline,
          slaPausedAt: pausedAt,
          slaVersion: 2,
        }),
        createdAt: originalStart,
        assignedToId: adminActor.id,
      };

      const resumedTicket = {
        ...onHoldTicket,
        status: TicketStatus.IN_PROGRESS,
        slaStartedAt: new Date(originalStart.getTime() + 30 * 60 * 1000),
        slaDeadline: new Date(originalDeadline.getTime() + 30 * 60 * 1000),
        slaPausedAt: null,
        slaVersion: 3,
      };

      ticketFindFirstMock.mockResolvedValue(onHoldTicket);
      ticketFindUniqueOrThrowMock.mockResolvedValue(resumedTicket);

      const result = await updateTicketStatus({
        ticketId,
        organisationId: orgAId,
        actor: adminActor,
        newStatus: TicketStatus.IN_PROGRESS,
      });

      expect(result.slaVersion).toBe(3);
      expect(result.slaPausedAt).toBeNull();
      expect(queueAddMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).toHaveBeenNthCalledWith(
        1,
        "sla-warning",
        expect.objectContaining({ slaVersion: 3 }),
        expect.objectContaining({
          jobId: buildSlaJobId("warning", orgAId, ticketId, 3),
        })
      );
    });
  });
});
