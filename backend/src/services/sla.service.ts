import prisma from "../lib/prisma";
import { isWorkerModeEnabled } from "../lib/redis";
import {
  buildSlaJobId,
  getSlaJobName,
  slaQueue,
  SlaJobData,
  SlaJobType,
  SlaQueueLike,
} from "../queues/sla.queue";
import { emitTicketChanged } from "../socket";
import { TicketPriority, TicketStatus } from "../generated/prisma/enums";
import {
  calculateBusinessDueDate,
  calculateBusinessMinutes,
  calculateBusinessStartDate,
  getOptionalPropertyBusinessHoursConfig,
} from "./businessHours.service";
import {
  SLA_WARNING_RATIO,
  DEFAULT_SLA_MINUTES_BY_PRIORITY,
  SlaThresholds,
  getSlaDurationMs,
  calculateSlaDeadline,
  calculateSlaThresholds,
} from "./sla-duration";

export {
  SLA_WARNING_RATIO,
  DEFAULT_SLA_MINUTES_BY_PRIORITY,
  SlaThresholds,
  getSlaDurationMs,
  calculateSlaDeadline,
  calculateSlaThresholds,
};

export const INELIGIBLE_SLA_STATUSES: readonly TicketStatus[] = [
  TicketStatus.RESOLVED,
  TicketStatus.CLOSED,
  TicketStatus.ON_HOLD,
];

export interface TicketSlaSnapshot {
  id: string;
  organisationId: string;
  status: TicketStatus;
  priority: TicketPriority;
  mergedIntoId: string | null;
  slaStartedAt: Date | null;
  slaDeadline: Date | null;
  slaPausedAt: Date | null;
  slaWarningSentAt: Date | null;
  slaEscalatedAt: Date | null;
  slaVersion: number;
  propertyId?: string | null;
}

export interface ScheduleSlaResult {
  warningScheduled: boolean;
  escalationScheduled: boolean;
  warningJobId?: string;
  escalationJobId?: string;
  warningDelayMs?: number;
  escalationDelayMs?: number;
  deduplicatedWarning?: boolean;
  deduplicatedEscalation?: boolean;
  skippedReason?: string;
}

export interface ExecuteSlaJobResult {
  status: "executed" | "skipped";
  reason?: string;
  type: SlaJobType;
  ticketId: string;
  organisationId: string;
  slaVersion: number;
}

export function calculateBusinessSlaResumeWindow(
  pausedAt: Date,
  now: Date,
  currentDeadline: Date,
  priority: TicketPriority,
  config: import("./businessHours.service").BusinessHoursConfig,
): { slaStartedAt: Date; slaDeadline: Date } {
  const remainingMinutes = calculateBusinessMinutes(pausedAt, currentDeadline, config);
  const slaDeadline = calculateBusinessDueDate(now, remainingMinutes, config);
  const totalMinutes = getSlaDurationMs(priority) / 60_000;
  const slaStartedAt = calculateBusinessStartDate(slaDeadline, totalMinutes, config);
  return { slaStartedAt, slaDeadline };
}

export async function calculateSlaDeadlineForProperty(
  startedAt: Date,
  priority: TicketPriority,
  propertyId: string | null | undefined,
  organisationId: string,
): Promise<Date> {
  const calendar = await getOptionalPropertyBusinessHoursConfig(propertyId, organisationId);
  if (!calendar) return calculateSlaDeadline(startedAt, priority);
  return calculateBusinessDueDate(startedAt, getSlaDurationMs(priority) / 60_000, calendar);
}

export function isBusinessSlaWindow(
  startedAt: Date,
  deadline: Date,
  priority: TicketPriority,
  config: import("./businessHours.service").BusinessHoursConfig,
): boolean {
  return calculateBusinessDueDate(startedAt, getSlaDurationMs(priority) / 60_000, config).getTime() === deadline.getTime();
}

export async function getTicketSlaDisplayState(
  ticket: {
    status: TicketStatus;
    priority: TicketPriority;
    organisationId: string;
    propertyId?: string | null;
    property?: {
      businessStartMinute: number | null;
      businessEndMinute: number | null;
      workingDays: number[];
    } | null;
    slaStartedAt?: Date | null;
    slaDeadline?: Date | null;
    slaPausedAt?: Date | null;
  },
  now = new Date(),
): Promise<{ slaStatus: "RUNNING" | "PAUSED" | "STOPPED"; slaRemainingMs: number | null; slaCalculatedAt: Date }> {
  const slaStatus = ticket.status === TicketStatus.ON_HOLD || ticket.slaPausedAt
    ? "PAUSED"
    : ticket.status === TicketStatus.RESOLVED || ticket.status === TicketStatus.CLOSED
      ? "STOPPED"
      : "RUNNING";
  if (!ticket.slaDeadline || !ticket.slaStartedAt) return { slaStatus, slaRemainingMs: null, slaCalculatedAt: now };
  const reference = slaStatus === "PAUSED" ? ticket.slaPausedAt ?? now : now;
  const hasPreloadedUnconfiguredProperty =
    ticket.property &&
    (ticket.property.businessStartMinute == null ||
      ticket.property.businessEndMinute == null ||
      ticket.property.workingDays.length === 0);
  const calendar = hasPreloadedUnconfiguredProperty
    ? null
    : await getOptionalPropertyBusinessHoursConfig(ticket.propertyId, ticket.organisationId);
  const businessWindow = calendar && ticket.slaStartedAt && ticket.slaDeadline
    ? isBusinessSlaWindow(ticket.slaStartedAt, ticket.slaDeadline, ticket.priority, calendar)
    : false;
  const slaRemainingMs = calendar
    && businessWindow
    ? calculateBusinessMinutes(reference, ticket.slaDeadline, calendar) * 60_000
    : Math.max(0, ticket.slaDeadline.getTime() - reference.getTime());
  return { slaStatus, slaRemainingMs, slaCalculatedAt: now };
}

function logSla(
  level: "info" | "warn" | "error",
  event: string,
  details: Record<string, unknown>
): void {
  if (process.env.NODE_ENV === "test" && level === "info") {
    return;
  }
  const payload = JSON.stringify({
    scope: "sla",
    event,
    timestamp: new Date().toISOString(),
    ...details,
  });
  if (level === "error") {
    console.error(payload);
  } else if (level === "warn") {
    console.warn(payload);
  } else {
    console.log(payload);
  }
}

export function evaluateTicketSlaEligibility(
  ticket: TicketSlaSnapshot | null,
  jobData: SlaJobData
): { eligible: true } | { eligible: false; reason: string } {
  if (!ticket) {
    return { eligible: false, reason: "ticket_not_found" };
  }

  if (ticket.organisationId !== jobData.organisationId) {
    return { eligible: false, reason: "tenant_mismatch" };
  }

  if (ticket.mergedIntoId) {
    return { eligible: false, reason: "ticket_merged" };
  }

  if (
    ticket.status === TicketStatus.RESOLVED ||
    ticket.status === TicketStatus.CLOSED
  ) {
    return { eligible: false, reason: "ticket_terminal_status" };
  }

  if (ticket.status === TicketStatus.ON_HOLD || ticket.slaPausedAt !== null) {
    return { eligible: false, reason: "ticket_on_hold" };
  }

  if (!ticket.slaDeadline) {
    return { eligible: false, reason: "missing_sla_deadline" };
  }

  if (ticket.slaVersion !== jobData.slaVersion) {
    return { eligible: false, reason: "stale_sla_version" };
  }

  const expectedDeadlineMs = new Date(jobData.slaDeadlineIso).getTime();
  if (
    Number.isNaN(expectedDeadlineMs) ||
    ticket.slaDeadline.getTime() !== expectedDeadlineMs
  ) {
    return { eligible: false, reason: "stale_sla_deadline" };
  }

  if (jobData.type === "warning" && ticket.slaWarningSentAt !== null) {
    return { eligible: false, reason: "warning_already_sent" };
  }

  if (jobData.type === "escalation" && ticket.slaEscalatedAt !== null) {
    return { eligible: false, reason: "escalation_already_sent" };
  }

  return { eligible: true };
}

async function enqueueSingleSlaJob(
  queue: SlaQueueLike,
  data: SlaJobData,
  delayMs: number
): Promise<{ scheduled: boolean; deduplicated: boolean; jobId: string }> {
  const jobId = buildSlaJobId(
    data.type,
    data.organisationId,
    data.ticketId,
    data.slaVersion
  );

  const existing = await queue.getJob(jobId);
  if (existing) {
    logSla("info", "job_deduplicated", {
      jobId,
      type: data.type,
      ticketId: data.ticketId,
      organisationId: data.organisationId,
      slaVersion: data.slaVersion,
    });
    return { scheduled: false, deduplicated: true, jobId };
  }

  await queue.add(getSlaJobName(data.type), data, {
    jobId,
    delay: delayMs,
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 2000,
    },
    removeOnComplete: 200,
    removeOnFail: 200,
  });

  logSla("info", "job_scheduled", {
    jobId,
    type: data.type,
    ticketId: data.ticketId,
    organisationId: data.organisationId,
    slaVersion: data.slaVersion,
    delayMs,
    slaDeadlineIso: data.slaDeadlineIso,
  });

  return { scheduled: true, deduplicated: false, jobId };
}

export async function cancelTicketSlaJobs(
  organisationId: string,
  ticketId: string,
  slaVersion: number,
  queue: SlaQueueLike = slaQueue
): Promise<void> {
  if (slaVersion <= 0) return;

  const jobIds = [
    buildSlaJobId("warning", organisationId, ticketId, slaVersion),
    buildSlaJobId("escalation", organisationId, ticketId, slaVersion),
  ];

  for (const jobId of jobIds) {
    try {
      const job = await queue.getJob(jobId);
      if (job) {
        await job.remove();
        logSla("info", "job_cancelled", {
          jobId,
          ticketId,
          organisationId,
          slaVersion,
        });
      }
    } catch (err: any) {
      logSla("warn", "job_cancel_failed", {
        jobId,
        ticketId,
        organisationId,
        slaVersion,
        error: err?.message || "Unknown error",
      });
    }
  }
}

export async function scheduleTicketSlaJobs(
  ticket: TicketSlaSnapshot,
  options: {
    now?: Date;
    previousSlaVersion?: number;
    queue?: SlaQueueLike;
  } = {}
): Promise<ScheduleSlaResult> {
  const queue = options.queue ?? slaQueue;
  const now = options.now ?? new Date();

  if (
    typeof options.previousSlaVersion === "number" &&
    options.previousSlaVersion > 0 &&
    options.previousSlaVersion !== ticket.slaVersion
  ) {
    await cancelTicketSlaJobs(
      ticket.organisationId,
      ticket.id,
      options.previousSlaVersion,
      queue
    );
  }

  if (ticket.mergedIntoId) {
    if (ticket.slaVersion > 0 && ticket.slaVersion !== options.previousSlaVersion) {
      await cancelTicketSlaJobs(ticket.organisationId, ticket.id, ticket.slaVersion, queue);
    }
    return {
      warningScheduled: false,
      escalationScheduled: false,
      skippedReason: "ticket_merged",
    };
  }

  if (INELIGIBLE_SLA_STATUSES.includes(ticket.status) || ticket.slaPausedAt) {
    if (ticket.slaVersion > 0 && ticket.slaVersion !== options.previousSlaVersion) {
      await cancelTicketSlaJobs(ticket.organisationId, ticket.id, ticket.slaVersion, queue);
    }
    return {
      warningScheduled: false,
      escalationScheduled: false,
      skippedReason: "ticket_ineligible_status",
    };
  }

  if (!ticket.slaStartedAt || !ticket.slaDeadline) {
    return {
      warningScheduled: false,
      escalationScheduled: false,
      skippedReason: "missing_sla_window",
    };
  }

  const calendar = await getOptionalPropertyBusinessHoursConfig(ticket.propertyId, ticket.organisationId);
  const businessHours = calendar && isBusinessSlaWindow(
    ticket.slaStartedAt,
    ticket.slaDeadline,
    ticket.priority,
    calendar,
  ) ? calendar : undefined;
  const thresholds = calculateSlaThresholds(
    ticket.slaStartedAt,
    ticket.slaDeadline,
    now,
    businessHours,
  );
  const slaDeadlineIso = ticket.slaDeadline.toISOString();

  let warningScheduled = false;
  let deduplicatedWarning = false;
  let warningJobId: string | undefined;

  if (!ticket.slaWarningSentAt) {
    const res = await enqueueSingleSlaJob(
      queue,
      {
        type: "warning",
        ticketId: ticket.id,
        organisationId: ticket.organisationId,
        slaVersion: ticket.slaVersion,
        slaDeadlineIso,
      },
      thresholds.warningDelayMs
    );
    warningScheduled = res.scheduled;
    deduplicatedWarning = res.deduplicated;
    warningJobId = res.jobId;
  }

  let escalationScheduled = false;
  let deduplicatedEscalation = false;
  let escalationJobId: string | undefined;

  if (!ticket.slaEscalatedAt) {
    const res = await enqueueSingleSlaJob(
      queue,
      {
        type: "escalation",
        ticketId: ticket.id,
        organisationId: ticket.organisationId,
        slaVersion: ticket.slaVersion,
        slaDeadlineIso,
      },
      thresholds.escalationDelayMs
    );
    escalationScheduled = res.scheduled;
    deduplicatedEscalation = res.deduplicated;
    escalationJobId = res.jobId;
  }

  return {
    warningScheduled,
    escalationScheduled,
    warningJobId,
    escalationJobId,
    warningDelayMs: thresholds.warningDelayMs,
    escalationDelayMs: thresholds.escalationDelayMs,
    deduplicatedWarning,
    deduplicatedEscalation,
  };
}

/**
 * Best-effort synchronisation of SLA BullMQ jobs from ticket lifecycle methods.
 * Never throws so Phase 1 ticket API operations stay resilient when Redis is
 * optional or temporarily unreachable.
 */
export async function syncTicketSlaJobs(
  ticket: TicketSlaSnapshot,
  options: {
    now?: Date;
    previousSlaVersion?: number;
    cancelOnly?: boolean;
    queue?: SlaQueueLike;
  } = {}
): Promise<ScheduleSlaResult> {
  if (!options.queue && !isWorkerModeEnabled()) {
    return {
      warningScheduled: false,
      escalationScheduled: false,
      skippedReason: "redis_not_configured",
    };
  }

  try {
    if (options.cancelOnly) {
      const versionToCancel =
        options.previousSlaVersion ?? Math.max(0, ticket.slaVersion - 1);
      if (versionToCancel > 0) {
        await cancelTicketSlaJobs(
          ticket.organisationId,
          ticket.id,
          versionToCancel,
          options.queue ?? slaQueue
        );
      }
      return {
        warningScheduled: false,
        escalationScheduled: false,
        skippedReason: "cancelled",
      };
    }

    return await scheduleTicketSlaJobs(ticket, options);
  } catch (err: any) {
    logSla("error", "job_sync_failed", {
      ticketId: ticket.id,
      organisationId: ticket.organisationId,
      slaVersion: ticket.slaVersion,
      error: err?.message || "Unknown error",
    });
    return {
      warningScheduled: false,
      escalationScheduled: false,
      skippedReason: "queue_error",
    };
  }
}

export async function executeSlaJob(
  jobData: SlaJobData
): Promise<ExecuteSlaJobResult> {
  const { type, ticketId, organisationId, slaVersion } = jobData;

  if (!ticketId || !organisationId || !Number.isInteger(slaVersion)) {
    logSla("warn", "job_skipped", {
      reason: "invalid_payload",
      type,
      ticketId,
      organisationId,
      slaVersion,
    });
    return {
      status: "skipped",
      reason: "invalid_payload",
      type,
      ticketId,
      organisationId,
      slaVersion,
    };
  }

  const latestTicket = await prisma.ticket.findUnique({
    where: {
      id_organisationId: {
        id: ticketId,
        organisationId,
      },
    },
    select: {
      id: true,
      organisationId: true,
      status: true,
      priority: true,
      mergedIntoId: true,
      slaStartedAt: true,
      slaDeadline: true,
      slaPausedAt: true,
      slaWarningSentAt: true,
      slaEscalatedAt: true,
      slaVersion: true,
      propertyId: true,
    },
  });

  const check = evaluateTicketSlaEligibility(latestTicket, jobData);
  if (!check.eligible) {
    logSla("info", "job_skipped", {
      reason: check.reason,
      type,
      ticketId,
      organisationId,
      jobSlaVersion: slaVersion,
      currentSlaVersion: latestTicket?.slaVersion ?? null,
      currentStatus: latestTicket?.status ?? null,
    });
    return {
      status: "skipped",
      reason: check.reason,
      type,
      ticketId,
      organisationId,
      slaVersion,
    };
  }

  const now = new Date();
  const acted = await prisma.$transaction(async (tx) => {
    const updateResult = await tx.ticket.updateMany({
      where: {
        id: ticketId,
        organisationId,
        slaVersion,
        mergedIntoId: null,
        slaPausedAt: null,
        slaDeadline: latestTicket!.slaDeadline,
        status: {
          notIn: [...INELIGIBLE_SLA_STATUSES],
        },
        ...(type === "warning"
          ? { slaWarningSentAt: null }
          : { slaEscalatedAt: null }),
      },
      data:
        type === "warning"
          ? { slaWarningSentAt: now }
          : { slaEscalatedAt: now },
    });

    if (updateResult.count !== 1) {
      return false;
    }

    const thresholdPercent = type === "warning" ? 75 : 100;
    const eventType =
      type === "warning" ? "SLA_WARNING_75" : "SLA_ESCALATED_100";
    const description =
      type === "warning"
        ? "75% SLA threshold reached; warning notification issued"
        : "100% SLA deadline reached; ticket escalated";

    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId,
        actorId: null,
        eventType,
        description,
        metadata: {
          thresholdPercent,
          slaVersion,
          slaDeadline: latestTicket!.slaDeadline?.toISOString() ?? null,
          triggeredAt: now.toISOString(),
        },
      },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId: null,
        action:
          type === "warning"
            ? "SLA_WARNING_TRIGGERED"
            : "SLA_ESCALATION_TRIGGERED",
        entityType: "Ticket",
        entityId: ticketId,
        newValues: {
          thresholdPercent,
          slaVersion,
          slaDeadline: latestTicket!.slaDeadline?.toISOString() ?? null,
        },
      },
    });

    return true;
  });

  if (!acted) {
    logSla("info", "job_skipped", {
      reason: "concurrent_state_change",
      type,
      ticketId,
      organisationId,
      slaVersion,
    });
    return {
      status: "skipped",
      reason: "concurrent_state_change",
      type,
      ticketId,
      organisationId,
      slaVersion,
    };
  }

  emitTicketChanged(
    organisationId,
    ticketId,
    type === "warning" ? "sla_warning" : "sla_escalated",
    "staff"
  );

  logSla("info", "job_executed", {
    type,
    ticketId,
    organisationId,
    slaVersion,
    slaDeadlineIso: jobData.slaDeadlineIso,
    triggeredAt: now.toISOString(),
  });

  return {
    status: "executed",
    type,
    ticketId,
    organisationId,
    slaVersion,
  };
}
