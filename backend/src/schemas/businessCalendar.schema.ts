import { z } from "zod";

const minute = z.number().int().min(0).max(1439);
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD").refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Invalid calendar date");

export const businessHoursSchema = z.object({
  timezone: z.string().trim().min(1).max(100).refine((timezone) => {
    try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); return true; }
    catch { return false; }
  }, "Timezone must be a valid IANA timezone"),
  businessStartMinute: minute,
  businessEndMinute: minute,
  workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7).refine((days) => new Set(days).size === days.length, "Working days must be unique"),
}).refine((value) => value.businessStartMinute < value.businessEndMinute, {
  message: "Opening time must be earlier than closing time",
  path: ["businessEndMinute"],
});

export const holidaySchema = z.object({
  name: z.string().trim().min(1).max(120),
  date: dateOnly,
});

export const shutdownSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startMinute: minute,
  endMinute: minute,
}).refine((value) => value.startMinute !== value.endMinute, {
  message: "Shutdown start and end times must differ",
  path: ["endMinute"],
});

export type BusinessHoursInput = z.infer<typeof businessHoursSchema>;
export type HolidayInput = z.infer<typeof holidaySchema>;
export type ShutdownInput = z.infer<typeof shutdownSchema>;
