import { afterEach, describe, expect, it, vi } from "vitest";
import { calculateBusinessMinutes } from "../../src/services/businessHours.service";

describe("Business Hours SLA Calculation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("should exclude Saturday and Sunday when calculating business hours", () => {
    vi.useFakeTimers();

    // Friday, 11 December 2026, 4:00 PM UTC
    vi.setSystemTime(new Date("2026-12-11T16:00:00.000Z"));

    const start = new Date();

    // Move fake clock forward to Monday, 14 December, 11:00 AM UTC
    vi.advanceTimersByTime(67 * 60 * 60 * 1000);

    const end = new Date();

    const result = calculateBusinessMinutes(start, end, {
      timezone: "UTC",
      startHour: 9,
      endHour: 17,
      workingDays: [1, 2, 3, 4, 5],
      holidays: [],
    });

    // Friday: 1 hour + Monday: 2 hours = 180 minutes
    expect(result).toBe(180);
  });

  it("should exclude configured holidays from business hours", () => {
    vi.useFakeTimers();

    // Friday, 11 December 2026, 4:00 PM UTC
    vi.setSystemTime(new Date("2026-12-11T16:00:00.000Z"));

    const start = new Date();

    // Move fake clock forward to Tuesday, 15 December, 11:00 AM UTC
    vi.advanceTimersByTime(91 * 60 * 60 * 1000);

    const end = new Date();

    const result = calculateBusinessMinutes(start, end, {
      timezone: "UTC",
      startHour: 9,
      endHour: 17,
      workingDays: [1, 2, 3, 4, 5],
      holidays: ["2026-12-14"],
    });

    // Friday: 1 hour + Monday holiday: 0 + Tuesday: 2 hours
    expect(result).toBe(180);
  });
});