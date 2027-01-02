import prisma from "../lib/prisma";
import { isWorkerModeEnabled } from "../lib/redis";
import { TicketPriority, TicketStatus, UserRole } from "../generated/prisma/enums";
import { slaQueue } from "../queues/sla.queue";
import { emitTicketChanged } from "../socket";

export const QUIET_HOURS_START = 22; // 22:00 local time
export const QUIET_HOURS_END = 7;    // 07:00 local time

export function getLocalHourInTimezone(date: Date, timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone || "UTC",
      hour: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const hourStr = parts.find((p) => p.type === "hour")?.value ?? "0";
    const parsed = Number(hourStr);
    return parsed === 24 ? 0 : parsed;
  } catch {
    return date.getUTCHours();
  }
}

/**
 * CR-2: Quiet hours are 22:00 inclusive through 07:00 exclusive in the property's timezone.
 */
export function isInQuietHours(date: Date, timezone: string = "UTC"): boolean {
  const hour = getLocalHourInTimezone(date, timezone);
  return hour >= QUIET_HOURS_START || hour < QUIET_HOURS_END;
}

export function buildOnCallPageJobId(organisationId: string, ticketId: string): string {
  return `oncall-page_${organisationId}_${ticketId}`;
}

export function buildOnCallIdempotencyKey(organisationId: string, ticketId: string): string {
  return `cr2-page_${organisationId}_${ticketId}`;
}

export interface OnCallPageJobPayload {
  ticketId: string;
  organisationId: string;
  windowTimezone: string;
  raisedAtIso: string;
}

export async function executeOnCallPage(payload: OnCallPageJobPayload): Promise<{
  status: "paged" | "skipped";
  reason?: string;
  pageId?: string;
  technicianId?: string | null;
}> {
  const { ticketId, organisationId, windowTimezone, raisedAtIso } = payload;
  const idempotencyKey = buildOnCallIdempotencyKey(organisationId, ticketId);

  const ticket = await prisma.ticket.findUnique({
    where: { id_organisationId: { id: ticketId, organisationId } },
    select: {
      id: true,
      organisationId: true,
      priority: true,
      status: true,
      mergedIntoId: true,
      title: true,
    },
  });

  if (!ticket) {
    return { status: "skipped", reason: "ticket_not_found" };
  }
  if (ticket.priority !== TicketPriority.URGENT) {
    return { status: "skipped", reason: "not_urgent" };
  }
  if (
    ticket.mergedIntoId ||
    ticket.status === TicketStatus.RESOLVED ||
    ticket.status === TicketStatus.CLOSED
  ) {
    return { status: "skipped", reason: "ticket_ineligible" };
  }

  const existing = await prisma.onCallPage.findUnique({
    where: { idempotencyKey },
  });
  if (existing) {
    return {
      status: "skipped",
      reason: "already_paged",
      pageId: existing.id,
      technicianId: existing.technicianId,
    };
  }

  // Prefer explicitly designated on-call active/available technician, falling back to any active/available technician
  const onCallTech =
    (await prisma.user.findFirst({
      where: {
        organisationId,
        role: UserRole.TECHNICIAN,
        isActive: true,
        isAvailable: true,
        isOnCall: true,
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, email: true },
    })) ??
    (await prisma.user.findFirst({
      where: {
        organisationId,
        role: UserRole.TECHNICIAN,
        isActive: true,
        isAvailable: true,
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, email: true },
    }));

  try {
    const page = await prisma.$transaction(async (tx) => {
      const created = await tx.onCallPage.create({
        data: {
          organisationId,
          ticketId,
          technicianId: onCallTech?.id ?? null,
          channel: "ON_CALL_PAGER",
          status: onCallTech ? "PAGED" : "NO_ONCALL_TECH_AVAILABLE",
          idempotencyKey,
          windowTimezone,
          metadata: {
            raisedAtIso,
            technicianName: onCallTech?.name ?? null,
            technicianEmail: onCallTech?.email ?? null,
          },
        },
      });

      await tx.ticketEvent.create({
        data: {
          organisationId,
          ticketId,
          actorId: null,
          eventType: "ON_CALL_PAGED",
          description: onCallTech
            ? `CR-2 quiet-hours urgent ticket paged on-call technician ${onCallTech.name}`
            : "CR-2 quiet-hours urgent ticket logged (no active on-call technician available)",
          metadata: {
            pageId: created.id,
            technicianId: onCallTech?.id ?? null,
            windowTimezone,
            raisedAtIso,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organisationId,
          actorId: null,
          action: "URGENT_TICKET_PAGED",
          entityType: "OnCallPage",
          entityId: created.id,
          newValues: {
            ticketId,
            technicianId: onCallTech?.id ?? null,
            status: created.status,
            windowTimezone,
          },
        },
      });

      return created;
    });

    emitTicketChanged(organisationId, ticketId, "on_call_paged", "staff");

    return {
      status: "paged",
      pageId: page.id,
      technicianId: page.technicianId,
    };
  } catch (err: any) {
    if (err?.code === "P2002") {
      return { status: "skipped", reason: "already_paged_race" };
    }
    throw err;
  }
}

export async function dispatchUrgentOnCallPage(payload: OnCallPageJobPayload) {
  if (isWorkerModeEnabled()) {
    const jobId = buildOnCallPageJobId(payload.organisationId, payload.ticketId);
    const existing = await slaQueue.getJob(jobId);
    if (!existing) {
      await slaQueue.add("urgent-oncall-page", payload as any, {
        jobId,
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: 200,
        removeOnFail: 200,
      });
    }
    return { queued: true, jobId };
  }

  return executeOnCallPage(payload);
}

export async function listOnCallPages(organisationId: string) {
  return prisma.onCallPage.findMany({
    where: { organisationId },
    include: {
      ticket: { select: { id: true, title: true, priority: true, status: true } },
      technician: { select: { id: true, name: true, email: true } },
    },
    orderBy: { triggeredAt: "desc" },
    take: 50,
  });
}
