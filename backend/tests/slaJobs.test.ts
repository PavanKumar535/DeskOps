import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Job } from "bullmq";
import { TicketPriority, TicketStatus, UserRole } from "../src/generated/prisma/enums";

const {
  ticketFindUniqueMock,
  ticketFindFirstMock,
  ticketFindManyMock,
  ticketFindUniqueOrThrowMock,
  ticketUpdateManyMock,
  ticketCreateMock,
  ticketEventCreateMock,
  auditLogCreateMock,
  commentUpdateManyMock,
  ticketWatcherFindManyMock,
  ticketWatcherCreateManyMock,
  ticketWatcherDeleteManyMock,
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
  const ticketFindManyMock = vi.fn();
  const ticketFindUniqueOrThrowMock = vi.fn();
  const ticketUpdateManyMock = vi.fn();
  const ticketCreateMock = vi.fn();
  const ticketEventCreateMock = vi.fn();
  const auditLogCreateMock = vi.fn();
  const commentUpdateManyMock = vi.fn();
  const ticketWatcherFindManyMock = vi.fn();
  const ticketWatcherCreateManyMock = vi.fn();
  const ticketWatcherDeleteManyMock = vi.fn();
  const propertyFindFirstMock = vi.fn();
  const unitFindFirstMock = vi.fn();
  const userFindUniqueMock = vi.fn();

  const txMock = {
    ticket: {
      findUnique: ticketFindUniqueMock,
      findFirst: ticketFindFirstMock,
      findMany: ticketFindManyMock,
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
    comment: {
      updateMany: commentUpdateManyMock,
    },
    ticketWatcher: {
      findMany: ticketWatcherFindManyMock,
      createMany: ticketWatcherCreateManyMock,
      deleteMany: ticketWatcherDeleteManyMock,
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
    ticketFindManyMock,
    ticketFindUniqueOrThrowMock,
    ticketUpdateManyMock,
    ticketCreateMock,
    ticketEventCreateMock,
    auditLogCreateMock,
    commentUpdateManyMock,
    ticketWatcherFindManyMock,
    ticketWatcherCreateManyMock,
    ticketWatcherDeleteManyMock,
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
  calculateBusinessSlaResumeWindow,
  calculateSlaThresholds,
  executeSlaJob,
  scheduleTicketSlaJobs,
  TicketSlaSnapshot,
} from "../src/services/sla.service";
import { buildSlaJobId, SlaJobData } from "../src/queues/sla.queue";
import { processSlaJob } from "../src/workers/sla.worker";
import {
  assignTicket,
  closeTicket,
  createTicket,
  mergeTickets,
  reopenTicket,
  resolveTicket,
  triageTicket,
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
    commentUpdateManyMock.mockResolvedValue({ count: 0 });
    ticketWatcherFindManyMock.mockResolvedValue([]);
    ticketWatcherCreateManyMock.mockResolvedValue({ count: 0 });
    ticketWatcherDeleteManyMock.mockResolvedValue({ count: 0 });
  });

  it("resumes a calendar SLA without consuming a weekend or configured holiday", () => {
    vi.stubEnv("SLA_URGENT_MINUTES", "120");
    const window = calculateBusinessSlaResumeWindow(
      new Date("2026-12-11T16:30:00.000Z"),
      new Date("2026-12-15T09:00:00.000Z"),
      new Date("2026-12-15T10:00:00.000Z"),
      TicketPriority.URGENT,
      {
        timezone: "UTC",
        startHour: 9,
        endHour: 17,
        workingDays: [1, 2, 3, 4, 5],
        holidays: ["2026-12-14"],
      },
    );
    expect(window.slaDeadline.toISOString()).toBe("2026-12-15T10:30:00.000Z");
    expect(window.slaStartedAt.toISOString()).toBe("2026-12-11T16:30:00.000Z");
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.useRealTimers();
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

  describe("4. Full ticket update coverage, fake timers, and concurrency safety", () => {
    it("schedules initial 75% warning and 100% escalation jobs when a ticket is created", async () => {
      vi.useFakeTimers();
      const createdAt = new Date("2026-12-20T09:00:00.000Z");
      vi.setSystemTime(createdAt);

      const propId = "55555555-5555-5555-5555-555555555555";
      const unitId = "66666666-6666-6666-6666-666666666666";
      propertyFindFirstMock.mockResolvedValue({ id: propId, organisationId: orgAId });
      unitFindFirstMock.mockResolvedValue({ id: unitId, propertyId: propId, organisationId: orgAId });
      ticketCreateMock.mockImplementation(async ({ data }: { data: any }) => ({
        id: ticketId,
        ...data,
        mergedIntoId: null,
        slaPausedAt: null,
        slaWarningSentAt: null,
        slaEscalatedAt: null,
      }));

      const created = await createTicket(orgAId, adminActor, {
        title: "Urgent power outage",
        description: "Main breaker tripped in basement",
        priority: "URGENT",
        category: "Electrical",
        propertyId: propId,
        unitId,
      });

      expect(created.slaVersion).toBe(1);
      expect(queueAddMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).toHaveBeenNthCalledWith(
        1,
        "sla-warning",
        expect.objectContaining({
          type: "warning",
          ticketId,
          organisationId: orgAId,
          slaVersion: 1,
        }),
        expect.objectContaining({
          jobId: buildSlaJobId("warning", orgAId, ticketId, 1),
          delay: 3 * 60 * 60 * 1000,
        })
      );
      expect(queueAddMock).toHaveBeenNthCalledWith(
        2,
        "sla-escalation",
        expect.objectContaining({
          type: "escalation",
          ticketId,
          organisationId: orgAId,
          slaVersion: 1,
        }),
        expect.objectContaining({
          jobId: buildSlaJobId("escalation", orgAId, ticketId, 1),
          delay: 4 * 60 * 60 * 1000,
        })
      );
    });

    it("cancels obsolete jobs and reschedules when priority changes during triage", async () => {
      vi.useFakeTimers();
      const createdAt = new Date("2026-12-20T09:00:00.000Z");
      vi.setSystemTime(new Date("2026-12-20T09:30:00.000Z"));

      const newTicket = {
        ...makeTicketSnapshot({
          status: TicketStatus.NEW,
          priority: TicketPriority.MEDIUM,
          slaStartedAt: createdAt,
          slaDeadline: new Date("2026-12-21T09:00:00.000Z"),
          slaVersion: 1,
        }),
        createdAt,
        assignedToId: null,
      };
      const urgentDeadline = new Date("2026-12-20T13:00:00.000Z"); // 4h from createdAt
      const triagedTicket = {
        ...newTicket,
        status: TicketStatus.TRIAGED,
        priority: TicketPriority.URGENT,
        slaDeadline: urgentDeadline,
        slaVersion: 2,
      };

      const removeOldMock = vi.fn().mockResolvedValue(undefined);
      queueGetJobMock.mockImplementation(async (jobId: string) =>
        jobId.endsWith("_v1") ? { remove: removeOldMock } : null
      );
      ticketFindFirstMock.mockResolvedValue(newTicket);
      ticketFindUniqueOrThrowMock.mockResolvedValue(triagedTicket);

      const res = await triageTicket(ticketId, orgAId, adminActor, {
        priority: "URGENT",
        category: "Electrical",
      });

      expect(res.slaVersion).toBe(2);
      expect(ticketUpdateManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            priority: TicketPriority.URGENT,
            slaDeadline: urgentDeadline,
            slaWarningSentAt: null,
            slaEscalatedAt: null,
            slaVersion: 2,
          }),
        })
      );
      expect(removeOldMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).toHaveBeenNthCalledWith(
        1,
        "sla-warning",
        expect.objectContaining({
          slaVersion: 2,
          slaDeadlineIso: urgentDeadline.toISOString(),
        }),
        expect.objectContaining({
          jobId: buildSlaJobId("warning", orgAId, ticketId, 2),
          delay: 2.5 * 60 * 60 * 1000, // 75% of 4h = 12:00, minus now 09:30 = 2.5h
        })
      );
      expect(queueAddMock).toHaveBeenNthCalledWith(
        2,
        "sla-escalation",
        expect.objectContaining({
          slaVersion: 2,
          slaDeadlineIso: urgentDeadline.toISOString(),
        }),
        expect.objectContaining({
          jobId: buildSlaJobId("escalation", orgAId, ticketId, 2),
          delay: 3.5 * 60 * 60 * 1000, // 13:00 - 09:30 = 3.5h
        })
      );
    });

    it("does not unnecessarily reschedule jobs on updates that do not affect SLA", async () => {
      const triagedBase = {
        ...makeTicketSnapshot({
          status: TicketStatus.NEW,
          priority: TicketPriority.HIGH,
          slaVersion: 1,
        }),
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        assignedToId: null,
      };

      // 1. Triage changing category only (same priority)
      ticketFindFirstMock.mockResolvedValueOnce(triagedBase);
      ticketFindUniqueOrThrowMock.mockResolvedValueOnce({
        ...triagedBase,
        status: TicketStatus.TRIAGED,
        category: "HVAC",
      });
      await triageTicket(ticketId, orgAId, adminActor, {
        priority: "HIGH",
        category: "HVAC",
      });

      // 2. Assigning technician (TRIAGED -> ASSIGNED)
      const techId = "77777777-7777-7777-7777-777777777777";
      ticketFindFirstMock.mockResolvedValueOnce({
        ...triagedBase,
        status: TicketStatus.TRIAGED,
      });
      userFindUniqueMock.mockResolvedValueOnce({
        id: techId,
        organisationId: orgAId,
        role: UserRole.TECHNICIAN,
        name: "Tom Tech",
        email: "tech@acme.com",
      });
      ticketFindUniqueOrThrowMock.mockResolvedValueOnce({
        ...triagedBase,
        status: TicketStatus.ASSIGNED,
        assignedToId: techId,
      });
      await assignTicket(ticketId, orgAId, techId, adminActor);

      // 3. Moving ASSIGNED -> IN_PROGRESS
      ticketFindFirstMock.mockResolvedValueOnce({
        ...triagedBase,
        status: TicketStatus.ASSIGNED,
        assignedToId: techId,
      });
      ticketFindUniqueOrThrowMock.mockResolvedValueOnce({
        ...triagedBase,
        status: TicketStatus.IN_PROGRESS,
        assignedToId: techId,
      });
      await updateTicketStatus({
        ticketId,
        organisationId: orgAId,
        actor: adminActor,
        newStatus: TicketStatus.IN_PROGRESS,
      });

      expect(queueAddMock).not.toHaveBeenCalled();
      expect(queueGetJobMock).not.toHaveBeenCalled();
    });

    it("pauses SLA on ON_HOLD, cancels pending jobs, and restores exact remaining SLA time on resume", async () => {
      vi.useFakeTimers();
      const start = new Date("2026-12-20T10:00:00.000Z");
      const deadline = new Date("2026-12-20T14:00:00.000Z"); // 4h SLA, warning at 13:00

      // Put on hold after 1 hour of active work (3 hours remaining)
      const holdTime = new Date("2026-12-20T11:00:00.000Z");
      vi.setSystemTime(holdTime);

      const activeTicket = {
        ...makeTicketSnapshot({
          status: TicketStatus.IN_PROGRESS,
          slaStartedAt: start,
          slaDeadline: deadline,
          slaVersion: 1,
        }),
        createdAt: start,
        assignedToId: adminActor.id,
      };
      const pausedTicket = {
        ...activeTicket,
        status: TicketStatus.ON_HOLD,
        slaPausedAt: holdTime,
        slaVersion: 2,
      };

      const removeV1Mock = vi.fn().mockResolvedValue(undefined);
      queueGetJobMock.mockImplementation(async (jobId: string) =>
        jobId.endsWith("_v1") ? { remove: removeV1Mock } : null
      );
      ticketFindFirstMock.mockResolvedValueOnce(activeTicket);
      ticketFindUniqueOrThrowMock.mockResolvedValueOnce(pausedTicket);

      const holdResult = await updateTicketStatus({
        ticketId,
        organisationId: orgAId,
        actor: adminActor,
        newStatus: TicketStatus.ON_HOLD,
      });

      expect(holdResult.slaVersion).toBe(2);
      expect(ticketUpdateManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: TicketStatus.ON_HOLD,
            slaPausedAt: holdTime,
            slaVersion: 2,
          }),
        })
      );
      expect(removeV1Mock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).not.toHaveBeenCalled();

      // Advance clock by 90 minutes on hold, then resume
      const resumeTime = new Date("2026-12-20T12:30:00.000Z");
      vi.setSystemTime(resumeTime);
      vi.clearAllMocks();
      queueGetJobMock.mockResolvedValue(null);
      ticketUpdateManyMock.mockResolvedValue({ count: 1 });
      ticketEventCreateMock.mockResolvedValue({ id: "event-2" });

      const expectedShiftedStart = new Date("2026-12-20T11:30:00.000Z");
      const expectedShiftedDeadline = new Date("2026-12-20T15:30:00.000Z"); // still 3h remaining

      ticketFindFirstMock.mockResolvedValueOnce(pausedTicket);
      ticketFindUniqueOrThrowMock.mockResolvedValueOnce({
        ...pausedTicket,
        status: TicketStatus.IN_PROGRESS,
        slaStartedAt: expectedShiftedStart,
        slaDeadline: expectedShiftedDeadline,
        slaPausedAt: null,
        slaVersion: 3,
      });

      await updateTicketStatus({
        ticketId,
        organisationId: orgAId,
        actor: adminActor,
        newStatus: TicketStatus.IN_PROGRESS,
      });

      expect(ticketUpdateManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: TicketStatus.IN_PROGRESS,
            slaStartedAt: expectedShiftedStart,
            slaDeadline: expectedShiftedDeadline,
            slaPausedAt: null,
            slaVersion: 3,
          }),
        })
      );
      // Warning should fire after 2 more hours (1h before + 2h after = 3h = 75%), escalation after 3h
      expect(queueAddMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).toHaveBeenNthCalledWith(
        1,
        "sla-warning",
        expect.objectContaining({
          slaVersion: 3,
          slaDeadlineIso: expectedShiftedDeadline.toISOString(),
        }),
        expect.objectContaining({
          delay: 2 * 60 * 60 * 1000,
        })
      );
      expect(queueAddMock).toHaveBeenNthCalledWith(
        2,
        "sla-escalation",
        expect.objectContaining({
          slaVersion: 3,
          slaDeadlineIso: expectedShiftedDeadline.toISOString(),
        }),
        expect.objectContaining({
          delay: 3 * 60 * 60 * 1000,
        })
      );
    });

    it("does not re-schedule warning on resume if 75% warning was already sent prior to ON_HOLD", async () => {
      vi.useFakeTimers();
      const start = new Date("2026-12-20T10:00:00.000Z");
      const pausedAt = new Date("2026-12-20T13:30:00.000Z"); // 30m left
      const deadline = new Date("2026-12-20T14:00:00.000Z");
      const resumeAt = new Date("2026-12-20T14:00:00.000Z"); // 30m paused
      vi.setSystemTime(resumeAt);

      const pausedAfterWarning = {
        ...makeTicketSnapshot({
          status: TicketStatus.ON_HOLD,
          slaStartedAt: start,
          slaDeadline: deadline,
          slaPausedAt: pausedAt,
          slaWarningSentAt: new Date("2026-12-20T13:00:00.000Z"),
          slaVersion: 2,
        }),
        createdAt: start,
        assignedToId: adminActor.id,
      };
      const resumed = {
        ...pausedAfterWarning,
        status: TicketStatus.IN_PROGRESS,
        slaStartedAt: new Date("2026-12-20T10:30:00.000Z"),
        slaDeadline: new Date("2026-12-20T14:30:00.000Z"),
        slaPausedAt: null,
        slaVersion: 3,
      };

      ticketFindFirstMock.mockResolvedValueOnce(pausedAfterWarning);
      ticketFindUniqueOrThrowMock.mockResolvedValueOnce(resumed);

      await updateTicketStatus({
        ticketId,
        organisationId: orgAId,
        actor: adminActor,
        newStatus: TicketStatus.IN_PROGRESS,
      });

      expect(queueAddMock).toHaveBeenCalledTimes(1);
      expect(queueAddMock).toHaveBeenCalledWith(
        "sla-escalation",
        expect.objectContaining({ slaVersion: 3 }),
        expect.objectContaining({
          jobId: buildSlaJobId("escalation", orgAId, ticketId, 3),
          delay: 30 * 60 * 1000,
        })
      );
    });

    it("cancels pending jobs when ticket is closed and prevents escalation", async () => {
      const resolvedTicket = {
        ...makeTicketSnapshot({
          status: TicketStatus.RESOLVED,
          slaVersion: 2,
        }),
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        assignedToId: adminActor.id,
        reopenUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      };
      const closedTicket = {
        ...resolvedTicket,
        status: TicketStatus.CLOSED,
        slaVersion: 3,
      };

      const removeOldMock = vi.fn().mockResolvedValue(undefined);
      queueGetJobMock.mockImplementation(async (jobId: string) =>
        jobId.endsWith("_v2") ? { remove: removeOldMock } : null
      );
      ticketFindFirstMock.mockResolvedValueOnce(resolvedTicket);
      ticketFindUniqueOrThrowMock.mockResolvedValueOnce(closedTicket);

      const res = await closeTicket(ticketId, orgAId, adminActor);

      expect(res.slaVersion).toBe(3);
      expect(removeOldMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).not.toHaveBeenCalled();

      // Even if a prior escalation job somehow remained, worker skips CLOSED tickets
      ticketFindUniqueMock.mockResolvedValueOnce(closedTicket);
      const execRes = await executeSlaJob({
        type: "escalation",
        ticketId,
        organisationId: orgAId,
        slaVersion: 3,
        slaDeadlineIso: closedTicket.slaDeadline!.toISOString(),
      });
      expect(execRes).toMatchObject({ status: "skipped", reason: "ticket_terminal_status" });
    });

    it("schedules a fresh valid SLA schedule when a closed ticket is reopened", async () => {
      vi.useFakeTimers();
      const reopenTime = new Date("2026-12-21T08:00:00.000Z");
      vi.setSystemTime(reopenTime);

      const closedTicket = {
        ...makeTicketSnapshot({
          status: TicketStatus.CLOSED,
          priority: TicketPriority.URGENT,
          slaWarningSentAt: new Date("2026-12-20T13:00:00.000Z"),
          slaEscalatedAt: new Date("2026-12-20T14:00:00.000Z"),
          slaVersion: 3,
        }),
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        assignedToId: adminActor.id,
        reopenUntil: new Date("2026-12-27T08:00:00.000Z"),
      };
      const newDeadline = new Date("2026-12-21T12:00:00.000Z");
      const reopenedTicket = {
        ...closedTicket,
        status: TicketStatus.TRIAGED,
        assignedToId: null,
        slaStartedAt: reopenTime,
        slaDeadline: newDeadline,
        slaPausedAt: null,
        slaWarningSentAt: null,
        slaEscalatedAt: null,
        slaVersion: 4,
      };

      const removeOldMock = vi.fn().mockResolvedValue(undefined);
      queueGetJobMock.mockImplementation(async (jobId: string) =>
        jobId.endsWith("_v3") ? { remove: removeOldMock } : null
      );
      ticketFindFirstMock.mockResolvedValueOnce(closedTicket);
      ticketFindUniqueOrThrowMock.mockResolvedValueOnce(reopenedTicket);

      const result = await reopenTicket(ticketId, orgAId, adminActor, "Issue recurred");

      expect(result.slaVersion).toBe(4);
      expect(removeOldMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).toHaveBeenNthCalledWith(
        1,
        "sla-warning",
        expect.objectContaining({
          slaVersion: 4,
          slaDeadlineIso: newDeadline.toISOString(),
        }),
        expect.objectContaining({
          jobId: buildSlaJobId("warning", orgAId, ticketId, 4),
          delay: 3 * 60 * 60 * 1000,
        })
      );
      expect(queueAddMock).toHaveBeenNthCalledWith(
        2,
        "sla-escalation",
        expect.objectContaining({
          slaVersion: 4,
          slaDeadlineIso: newDeadline.toISOString(),
        }),
        expect.objectContaining({
          jobId: buildSlaJobId("escalation", orgAId, ticketId, 4),
          delay: 4 * 60 * 60 * 1000,
        })
      );
    });

    it("cancels pending SLA jobs on duplicate ticket when merged", async () => {
      const originalId = "88888888-8888-8888-8888-888888888888";
      const duplicateId = "99999999-9999-9999-9999-999999999999";

      const originalTicket = {
        ...makeTicketSnapshot({ id: originalId }),
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        assignedToId: null,
      };
      const duplicateTicket = {
        ...makeTicketSnapshot({ id: duplicateId, slaVersion: 2 }),
        createdAt: new Date("2026-12-20T10:05:00.000Z"),
        assignedToId: null,
      };
      const mergedDuplicate = {
        ...duplicateTicket,
        status: TicketStatus.CLOSED,
        mergedIntoId: originalId,
        slaPausedAt: null,
        slaVersion: 3,
      };

      const removeOldMock = vi.fn().mockResolvedValue(undefined);
      queueGetJobMock.mockImplementation(async (jobId: string) =>
        jobId.includes(duplicateId) && jobId.endsWith("_v2")
          ? { remove: removeOldMock }
          : null
      );

      ticketFindFirstMock
        .mockResolvedValueOnce(originalTicket)
        .mockResolvedValueOnce(duplicateTicket);
      ticketFindManyMock.mockResolvedValueOnce([{ id: duplicateId }]);
      ticketFindUniqueOrThrowMock.mockResolvedValueOnce(mergedDuplicate);

      const res = await mergeTickets(originalId, duplicateId, orgAId, adminActor);

      expect(res.mergedIntoId).toBe(originalId);
      expect(res.slaVersion).toBe(3);
      expect(removeOldMock).toHaveBeenCalledTimes(2);
      expect(queueAddMock).not.toHaveBeenCalled();
    });

    it("prevents inconsistent job mutations when concurrent updates race on slaVersion", async () => {
      const existingTicket = {
        ...makeTicketSnapshot({ slaVersion: 1 }),
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        assignedToId: adminActor.id,
      };

      // Simulate concurrent winner already incremented slaVersion so updateMany matches 0 rows
      ticketFindFirstMock.mockResolvedValueOnce(existingTicket);
      ticketUpdateManyMock.mockResolvedValueOnce({ count: 0 });

      await expect(
        updateTicketSlaDeadline(
          ticketId,
          orgAId,
          adminActor,
          new Date(Date.now() + 5 * 60 * 60 * 1000)
        )
      ).rejects.toMatchObject({ statusCode: 409 });

      // Concurrent resolve losing the slaVersion race also fails cleanly without touching queue
      ticketFindFirstMock.mockResolvedValueOnce(existingTicket);
      ticketUpdateManyMock.mockResolvedValueOnce({ count: 0 });

      await expect(
        resolveTicket(ticketId, orgAId, adminActor, "Resolved")
      ).rejects.toMatchObject({ statusCode: 409 });

      expect(queueGetJobMock).not.toHaveBeenCalled();
      expect(queueAddMock).not.toHaveBeenCalled();
    });
  });
});
