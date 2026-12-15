interface BusinessHoursConfig {
  timezone: string;
  startHour: number;
  endHour: number;
  workingDays: number[];
  holidays: string[];
}

export function calculateBusinessMinutes(
  start: Date,
  end: Date,
  config: BusinessHoursConfig
): number {
  // Temporary implementation for test-first development.
  return 0;
}