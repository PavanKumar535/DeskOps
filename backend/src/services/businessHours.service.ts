import prisma from "../lib/prisma";

export interface BusinessHoursConfig {
  timezone: string;
  startHour?: number;
  endHour?: number;
  startMinute?: number;
  endMinute?: number;
  workingDays: number[];
  holidays: string[];
  shutdownWindows?: Array<{
    dayOfWeek: number;
    startMinute: number;
    endMinute: number;
  }>;
}

/** Loads the persisted property calendar for calculations that need live configuration. */
export async function getPropertyBusinessHoursConfig(
  propertyId: string,
  organisationId: string,
): Promise<BusinessHoursConfig> {
  const property = await prisma.property.findFirst({
    where: { id: propertyId, organisationId },
    include: { shutdownWindows: true },
  });
  if (!property) throw new Error("Property not found in organisation");
  if (property.businessStartMinute == null || property.businessEndMinute == null || property.workingDays.length === 0) {
    throw new Error("Business hours are not configured for this property");
  }
  const holidays = await prisma.holiday.findMany({
    where: { organisationId },
    select: { date: true },
  });
  return {
    timezone: property.timezone,
    startMinute: property.businessStartMinute,
    endMinute: property.businessEndMinute,
    workingDays: property.workingDays,
    holidays: holidays.map(({ date }) => date.toISOString().slice(0, 10)),
    shutdownWindows: property.shutdownWindows.map(({ dayOfWeek, startMinute, endMinute }) => ({ dayOfWeek, startMinute, endMinute })),
  };
}

/** Returns null for legacy properties that have not configured a calendar. */
export async function getOptionalPropertyBusinessHoursConfig(
  propertyId: string | null | undefined,
  organisationId: string,
): Promise<BusinessHoursConfig | null> {
  if (!propertyId) return null;
  try {
    return await getPropertyBusinessHoursConfig(propertyId, organisationId);
  } catch (error) {
    if (error instanceof Error && error.message === "Business hours are not configured for this property") return null;
    throw error;
  }
}

function getDateParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";

  const weekdays: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: weekdays[get("weekday")],
    hour: Number(get("hour")),
    minute: Number(get("minute")),
  };
}

function dateKey(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function getOffset(date: Date, timezone: string): number {
  const parts = getDateParts(date, timezone);
  const utc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
  );

  return utc - Math.floor(date.getTime() / 60000) * 60000;
}

function zonedDateToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): Date {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let result = target;

  for (let i = 0; i < 3; i++) {
    const offset = getOffset(new Date(result), timezone);
    const next = target - offset;
    if (next === result) break;
    result = next;
  }

  return new Date(result);
}

function addDays(year: number, month: number, day: number, amount: number) {
  const date = new Date(Date.UTC(year, month - 1, day + amount));

  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function isWorkingDay(
  year: number,
  month: number,
  day: number,
  config: BusinessHoursConfig,
) {
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay();

  return (
    config.workingDays.includes(weekday) &&
    !config.holidays.includes(dateKey(year, month, day))
  );
}

function getShutdownIntervals(
  year: number,
  month: number,
  day: number,
  config: BusinessHoursConfig,
): Array<[number, number]> {
  const intervals: Array<[number, number]> = [];

  for (const window of config.shutdownWindows ?? []) {
    if (
      !Number.isInteger(window.dayOfWeek) ||
      window.dayOfWeek < 0 ||
      window.dayOfWeek > 6 ||
      window.startMinute < 0 ||
      window.startMinute >= 1440 ||
      window.endMinute < 0 ||
      window.endMinute >= 1440 ||
      window.startMinute === window.endMinute
    ) {
      throw new Error("Invalid shutdown window configuration");
    }

    const date = new Date(Date.UTC(year, month - 1, day));
    const weekday = date.getUTCDay();

    // A shutdown can continue from the previous day.
    if (weekday === window.dayOfWeek) {
      intervals.push([
        window.startMinute,
        window.endMinute > window.startMinute ? window.endMinute : 1440,
      ]);
    }

    if (
      weekday === (window.dayOfWeek + 1) % 7 &&
      window.endMinute < window.startMinute
    ) {
      intervals.push([0, window.endMinute]);
    }
  }

  return intervals;
}

export function calculateBusinessMinutes(
  start: Date,
  end: Date,
  config: BusinessHoursConfig,
): number {
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
    throw new Error("Invalid start or end date");
  }

  if (end <= start) return 0;

  const startMinute = config.startMinute ?? (config.startHour ?? -1) * 60;
  const endMinute = config.endMinute ?? (config.endHour ?? -1) * 60;
  if (!config.timezone || !config.workingDays.length || !Number.isInteger(startMinute) || !Number.isInteger(endMinute) || startMinute < 0 || endMinute > 1440 || startMinute >= endMinute) {
    throw new Error("Invalid business hours configuration");
  }

  // Validate timezone eagerly so an invalid persisted timezone produces a clear error.
  try { new Intl.DateTimeFormat("en-US", { timeZone: config.timezone }); }
  catch { throw new Error("Invalid business hours timezone"); }

  const startParts = getDateParts(start, config.timezone);
  let totalMinutes = 0;

  // Iterate through local calendar dates, not UTC dates.
  const first = addDays(startParts.year, startParts.month, startParts.day, -1);

  const lastParts = getDateParts(end, config.timezone);
  let current = first;

  while (
    Date.UTC(current.year, current.month - 1, current.day) <=
    Date.UTC(lastParts.year, lastParts.month - 1, lastParts.day)
  ) {
    if (isWorkingDay(current.year, current.month, current.day, config)) {
      const businessStart = zonedDateToUtc(
        current.year,
        current.month,
        current.day,
        Math.floor(startMinute / 60),
        startMinute % 60,
        config.timezone,
      );

      const businessEnd = zonedDateToUtc(
        current.year,
        current.month,
        current.day,
        Math.floor(endMinute / 60),
        endMinute % 60,
        config.timezone,
      );

      const intervalStart = Math.max(start.getTime(), businessStart.getTime());

      const intervalEnd = Math.min(end.getTime(), businessEnd.getTime());

      if (intervalEnd > intervalStart) {
        let availableMinutes = (intervalEnd - intervalStart) / 60000;

        const shutdowns = getShutdownIntervals(
          current.year,
          current.month,
          current.day,
          config,
        );

        const sortedShutdowns = shutdowns
          .map(([from, to]) => [Math.max(from, startMinute), Math.min(to, endMinute)] as [number, number])
          .filter(([from, to]) => to > from)
          .sort((a, b) => a[0] - b[0]);
        const mergedShutdowns: Array<[number, number]> = [];
        for (const [from, to] of sortedShutdowns) {
          const last = mergedShutdowns[mergedShutdowns.length - 1];
          if (last && from <= last[1]) last[1] = Math.max(last[1], to);
          else mergedShutdowns.push([from, to]);
        }

        for (const [from, to] of mergedShutdowns) {
          const shutdownStart = zonedDateToUtc(
            current.year,
            current.month,
            current.day,
            Math.floor(from / 60),
            from % 60,
            config.timezone,
          );

          const shutdownEnd =
            to === 1440
              ? zonedDateToUtc(
                  ...(Object.values(
                    addDays(current.year, current.month, current.day, 1),
                  ) as [number, number, number]),
                  0,
                  0,
                  config.timezone,
                )
              : zonedDateToUtc(
                  current.year,
                  current.month,
                  current.day,
                  Math.floor(to / 60),
                  to % 60,
                  config.timezone,
                );

          const overlapStart = Math.max(intervalStart, shutdownStart.getTime());

          const overlapEnd = Math.min(intervalEnd, shutdownEnd.getTime());

          if (overlapEnd > overlapStart) {
            availableMinutes -= (overlapEnd - overlapStart) / 60000;
          }
        }

        totalMinutes += Math.max(0, availableMinutes);
      }
    }

    current = addDays(current.year, current.month, current.day, 1);
  }

  // Keep the fractional minute. SLA display needs second-level precision so a
  // future deadline never appears expired merely because it is under one
  // whole business minute away.
  return totalMinutes;
}

export function calculateBusinessDueDate(
  start: Date,
  requiredBusinessMinutes: number,
  config: BusinessHoursConfig,
): Date {
  if (
    !Number.isFinite(requiredBusinessMinutes) ||
    requiredBusinessMinutes < 0
  ) {
    throw new Error("Invalid required business minutes");
  }

  if (!Number.isFinite(start.getTime())) {
    throw new Error("Invalid start date");
  }

  if (requiredBusinessMinutes === 0) {
    return new Date(start);
  }

  // Find an upper time limit that contains enough business minutes.
  let low = Math.floor(start.getTime() / 60000);
  let high = low + 1440;

  while (
    calculateBusinessMinutes(start, new Date(high * 60000), config) <
    requiredBusinessMinutes
  ) {
    high += high - low;

    if (high - low > 1440 * 3650) {
      throw new Error("Could not calculate SLA due date within 10 years");
    }
  }

  // Binary search for the earliest minute when the SLA is due.
  while (low < high) {
    const middle = Math.floor((low + high) / 2);

    const businessMinutes = calculateBusinessMinutes(
      start,
      new Date(middle * 60000),
      config,
    );

    if (businessMinutes >= requiredBusinessMinutes) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }

  return new Date(low * 60000);
}

/** Finds the latest clock start that contains the requested business minutes. */
export function calculateBusinessStartDate(
  end: Date,
  requiredBusinessMinutes: number,
  config: BusinessHoursConfig,
): Date {
  if (
    !Number.isFinite(requiredBusinessMinutes) ||
    requiredBusinessMinutes < 0
  ) {
    throw new Error("Invalid required business minutes");
  }
  if (!Number.isFinite(end.getTime())) {
    throw new Error("Invalid end date");
  }
  if (requiredBusinessMinutes === 0) return new Date(end);

  let high = Math.ceil(end.getTime() / 60000);
  let span = 1440;
  let low = high - span;

  while (
    calculateBusinessMinutes(new Date(low * 60000), end, config) <
    requiredBusinessMinutes
  ) {
    span *= 2;
    low = high - span;
    if (span > 1440 * 3650) {
      throw new Error("Could not calculate SLA start within 10 years");
    }
  }

  // Business minutes decrease monotonically as the candidate start advances.
  // Keep the latest start that still contains the complete requested duration.
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (
      calculateBusinessMinutes(new Date(middle * 60000), end, config) >=
      requiredBusinessMinutes
    ) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }

  return new Date(low * 60000);
}
