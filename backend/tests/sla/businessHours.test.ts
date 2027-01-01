import { afterEach, describe, expect, it, vi } from "vitest";
import {
  calculateBusinessMinutes,
  calculateBusinessDueDate,
  calculateBusinessStartDate,
} from "../../src/services/businessHours.service";

describe("Business Hours SLA Calculation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("should exclude Saturday and Sunday when calculating business hours", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T16:00:00.000Z"));

    const start = new Date();
    vi.advanceTimersByTime(67 * 60 * 60 * 1000);
    const end = new Date();

    const result = calculateBusinessMinutes(start, end, {
      timezone: "UTC",
      startHour: 9,
      endHour: 17,
      workingDays: [1, 2, 3, 4, 5],
      holidays: [],
    });

    expect(result).toBe(180);
  });

  it("preserves sub-minute business time for an unexpired SLA", () => {
    const remainingMinutes = calculateBusinessMinutes(
      new Date("2026-12-14T10:00:30.000Z"),
      new Date("2026-12-14T10:00:45.000Z"),
      {
        timezone: "UTC",
        startHour: 9,
        endHour: 17,
        workingDays: [1, 2, 3, 4, 5],
        holidays: [],
      },
    );

    expect(remainingMinutes * 60_000).toBe(15_000);
  });

  it("should exclude configured holidays from business hours", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T16:00:00.000Z"));

    const start = new Date();
    vi.advanceTimersByTime(91 * 60 * 60 * 1000);
    const end = new Date();

    const result = calculateBusinessMinutes(start, end, {
      timezone: "UTC",
      startHour: 9,
      endHour: 17,
      workingDays: [1, 2, 3, 4, 5],
      holidays: ["2026-12-14"],
    });

    expect(result).toBe(180);
  });

  it("should start SLA from the next working day when ticket is raised after business hours", () => {
    const start = new Date("2026-12-11T18:00:00.000Z");

    const result = calculateBusinessDueDate(start, 60, {
      timezone: "UTC",
      startHour: 9,
      endHour: 17,
      workingDays: [1, 2, 3, 4, 5],
      holidays: [],
    });

    expect(result.toISOString()).toBe("2026-12-14T10:00:00.000Z");
  });

  it("finds the effective SLA start across weekends and holidays", () => {
    const config = {
      timezone: "UTC",
      startHour: 9,
      endHour: 17,
      workingDays: [1, 2, 3, 4, 5],
      holidays: ["2026-12-14"],
    };
    const createdAt = new Date("2026-12-11T16:00:00.000Z");
    const deadline = calculateBusinessDueDate(createdAt, 120, config);

    expect(deadline.toISOString()).toBe("2026-12-15T10:00:00.000Z");
    const effectiveStart = calculateBusinessStartDate(deadline, 120, config);
    expect(effectiveStart.toISOString()).toBe("2026-12-11T16:00:00.000Z");
    expect(calculateBusinessMinutes(effectiveStart, deadline, config)).toBe(120);
  });

  it("preserves a partially consumed business SLA after a weekend pause", () => {
    const config = {
      timezone: "UTC",
      startHour: 9,
      endHour: 17,
      workingDays: [1, 2, 3, 4, 5],
      holidays: [],
    };
    const startedAt = new Date("2026-12-11T16:00:00.000Z");
    const originalDeadline = calculateBusinessDueDate(startedAt, 120, config);
    const pausedAt = new Date("2026-12-11T16:30:00.000Z");
    const resumedAt = new Date("2026-12-15T09:00:00.000Z");
    const remainingMinutes = calculateBusinessMinutes(
      pausedAt,
      originalDeadline,
      config,
    );
    const resumedDeadline = calculateBusinessDueDate(
      resumedAt,
      remainingMinutes,
      config,
    );
    const resumedEffectiveStart = calculateBusinessStartDate(
      resumedDeadline,
      120,
      config,
    );

    expect(remainingMinutes).toBe(90);
    expect(resumedDeadline.toISOString()).toBe("2026-12-15T10:30:00.000Z");
    expect(resumedEffectiveStart.toISOString()).toBe("2026-12-14T16:30:00.000Z");
    expect(calculateBusinessMinutes(resumedEffectiveStart, resumedDeadline, config)).toBe(120);
  });

  it("should exclude warehouse shutdown time from business minutes", () => {
    const start = new Date("2026-12-14T11:00:00.000Z");
    const end = new Date("2026-12-14T14:00:00.000Z");

    const result = calculateBusinessMinutes(start, end, {
      timezone: "UTC",
      startHour: 9,
      endHour: 17,
      workingDays: [1, 2, 3, 4, 5],
      holidays: [],
      shutdownWindows: [
        {
          dayOfWeek: 1,
          startMinute: 12 * 60,
          endMinute: 13 * 60,
        },
      ],
    });

    expect(result).toBe(120);
  });

  it("should start SLA when warehouse reopens if ticket is raised during shutdown", () => {
    const start = new Date("2026-12-14T12:30:00.000Z");

    const result = calculateBusinessDueDate(start, 60, {
      timezone: "UTC",
      startHour: 9,
      endHour: 17,
      workingDays: [1, 2, 3, 4, 5],
      holidays: [],
      shutdownWindows: [
        {
          dayOfWeek: 1,
          startMinute: 12 * 60,
          endMinute: 13 * 60,
        },
      ],
    });

    expect(result.toISOString()).toBe("2026-12-14T14:00:00.000Z");
  });

  it("should subtract overlapping shutdown windows only once", () => {
    const result = calculateBusinessMinutes(new Date("2026-12-14T11:00:00.000Z"), new Date("2026-12-14T15:00:00.000Z"), {
      timezone: "UTC", startHour: 9, endHour: 17, workingDays: [1, 2, 3, 4, 5], holidays: [],
      shutdownWindows: [
        { dayOfWeek: 1, startMinute: 12 * 60, endMinute: 13 * 60 + 30 },
        { dayOfWeek: 1, startMinute: 13 * 60, endMinute: 14 * 60 },
      ],
    });
    expect(result).toBe(120);
  });

  it("should exclude an overnight shutdown continuation on the next day", () => {
    const result = calculateBusinessMinutes(new Date("2026-12-15T09:00:00.000Z"), new Date("2026-12-15T12:00:00.000Z"), {
      timezone: "UTC", startHour: 9, endHour: 17, workingDays: [1, 2, 3, 4, 5], holidays: [],
      shutdownWindows: [{ dayOfWeek: 1, startMinute: 22 * 60, endMinute: 10 * 60 }],
    });
    expect(result).toBe(120);
  });

  it("should apply the property timezone across daylight-saving transitions", () => {
    const result = calculateBusinessMinutes(new Date("2026-03-06T19:00:00.000Z"), new Date("2026-03-09T15:00:00.000Z"), {
      timezone: "America/New_York", startHour: 9, endHour: 17, workingDays: [1, 2, 3, 4, 5], holidays: [],
    });
    expect(result).toBe(300);
  });

  it("should support minute-precision business hours from stored property configuration", () => {
    const result = calculateBusinessMinutes(new Date("2026-12-14T09:30:00.000Z"), new Date("2026-12-14T12:00:00.000Z"), {
      timezone: "UTC", startMinute: 9 * 60 + 15, endMinute: 12 * 60, workingDays: [1], holidays: [],
    });
    expect(result).toBe(150);
  });
});
