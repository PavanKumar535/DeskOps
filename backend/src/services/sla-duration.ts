import { TicketPriority } from "../generated/prisma/enums";
import { BusinessHoursConfig, calculateBusinessDueDate, calculateBusinessMinutes } from "./businessHours.service";

export const SLA_WARNING_RATIO = 0.75;

export const DEFAULT_SLA_MINUTES_BY_PRIORITY: Record<TicketPriority, number> = {
  [TicketPriority.URGENT]: 240, // 4 hours
  [TicketPriority.HIGH]: 480,   // 8 hours
  [TicketPriority.MEDIUM]: 1440, // 24 hours
  [TicketPriority.LOW]: 4320,   // 72 hours
};

export interface SlaThresholds {
  totalDurationMs: number;
  warningAt: Date;
  escalationAt: Date;
  warningDelayMs: number;
  escalationDelayMs: number;
}

export function getSlaDurationMs(priority: TicketPriority): number {
  const envKey = `SLA_${priority}_MINUTES`;
  const rawOverride = process.env[envKey];
  if (rawOverride) {
    const parsed = Number(rawOverride);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.round(parsed * 60 * 1000);
    }
  }
  const defaultMinutes =
    DEFAULT_SLA_MINUTES_BY_PRIORITY[priority] ??
    DEFAULT_SLA_MINUTES_BY_PRIORITY[TicketPriority.MEDIUM];
  return defaultMinutes * 60 * 1000;
}

export function calculateSlaDeadline(
  startedAt: Date,
  priority: TicketPriority
): Date {
  return new Date(startedAt.getTime() + getSlaDurationMs(priority));
}

export function calculateSlaThresholds(
  slaStartedAt: Date,
  slaDeadline: Date,
  now: Date = new Date(),
  businessHours?: BusinessHoursConfig,
): SlaThresholds {
  if (businessHours) {
    const totalBusinessMinutes = calculateBusinessMinutes(slaStartedAt, slaDeadline, businessHours);
    const warningAt = calculateBusinessDueDate(
      slaStartedAt,
      Math.floor(totalBusinessMinutes * SLA_WARNING_RATIO),
      businessHours,
    );
    return {
      totalDurationMs: totalBusinessMinutes * 60_000,
      warningAt,
      escalationAt: new Date(slaDeadline),
      warningDelayMs: Math.max(0, warningAt.getTime() - now.getTime()),
      escalationDelayMs: Math.max(0, slaDeadline.getTime() - now.getTime()),
    };
  }
  const totalDurationMs = Math.max(
    0,
    slaDeadline.getTime() - slaStartedAt.getTime()
  );
  const warningOffsetMs = Math.floor(totalDurationMs * SLA_WARNING_RATIO);
  const warningAt = new Date(slaStartedAt.getTime() + warningOffsetMs);
  const escalationAt = new Date(slaDeadline.getTime());

  return {
    totalDurationMs,
    warningAt,
    escalationAt,
    warningDelayMs: Math.max(0, warningAt.getTime() - now.getTime()),
    escalationDelayMs: Math.max(0, escalationAt.getTime() - now.getTime()),
  };
}
