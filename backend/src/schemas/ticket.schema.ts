
import { z } from "zod";

export const createTicketSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Title must be at least 3 characters")
    .max(200, "Title cannot exceed 200 characters"),
  description: z
    .string()
    .trim()
    .min(5, "Description must be at least 5 characters"),
  priority: z
    .enum(["LOW", "MEDIUM", "HIGH", "URGENT"])
    .optional()
    .default("MEDIUM"),
  category: z.string().trim().optional(),
  propertyId: z.string().uuid("Invalid property ID format"),
  unitId: z.string().uuid("Invalid unit ID format"),
  teamId: z.string().uuid("Invalid team ID format").optional(),
  assignmentStrategy: z
    .enum(["MANUAL", "ROUND_ROBIN", "LEAST_LOADED"])
    .optional(),
}).refine(
  (value) =>
    !value.assignmentStrategy ||
    value.assignmentStrategy === "MANUAL" ||
    Boolean(value.teamId),
  {
    message: "teamId is required when automatic assignmentStrategy is specified",
    path: ["teamId"],
  }
);

export const updateTicketStatusSchema = z.object({
  status: z.enum(
    [
      "IN_PROGRESS",
      "ON_HOLD",
    ],
    {
      message: "Invalid ticket status. Please provide a valid status.",
    }
  ),
});

export const triageTicketSchema = z.object({
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  category: z.string().trim().optional(),
});

export const assignTicketSchema = z
  .object({
    technicianId: z.string().uuid("Invalid technician user ID format").optional(),
    teamId: z.string().uuid("Invalid team ID format").optional(),
    strategy: z.enum(["MANUAL", "ROUND_ROBIN", "LEAST_LOADED"]).optional(),
  })
  .superRefine((value, ctx) => {
    const resolvedStrategy =
      value.strategy ?? (value.technicianId ? "MANUAL" : undefined);

    if (!resolvedStrategy) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Either technicianId (for MANUAL assignment) or strategy (ROUND_ROBIN / LEAST_LOADED) is required",
      });
      return;
    }

    if (resolvedStrategy === "MANUAL" && !value.technicianId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["technicianId"],
        message: "technicianId is required for MANUAL assignment",
      });
    }

    if (
      (resolvedStrategy === "ROUND_ROBIN" ||
        resolvedStrategy === "LEAST_LOADED") &&
      value.technicianId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["technicianId"],
        message: "technicianId must not be supplied with automatic assignment strategies",
      });
    }
  });

export const resolveTicketSchema = z.object({
  resolutionNotes: z.string().trim().optional(),
});

export const reopenTicketSchema = z.object({
  reason: z.string().trim().optional(),
}).default({});

export const updateTicketSlaSchema = z.object({
  slaDeadline: z.string().datetime({
    message: "slaDeadline must be a valid ISO-8601 datetime string",
  }),
});

export const DEFAULT_TICKET_PAGE_LIMIT = 25;
export const MAX_TICKET_PAGE_LIMIT = 100;

export const listTicketsQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int("limit must be an integer")
    .min(1, "limit must be at least 1")
    .max(MAX_TICKET_PAGE_LIMIT, `limit cannot exceed ${MAX_TICKET_PAGE_LIMIT}`)
    .optional()
    .default(DEFAULT_TICKET_PAGE_LIMIT),
  cursor: z.string().trim().min(1, "cursor cannot be empty").max(512, "Invalid pagination cursor").optional(),
  status: z
    .enum([
      "NEW",
      "TRIAGED",
      "ASSIGNED",
      "IN_PROGRESS",
      "ON_HOLD",
      "RESOLVED",
      "CLOSED",
      "REOPENED",
    ])
    .optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  search: z.string().trim().max(120, "search query cannot exceed 120 characters").optional(),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
});

export type CreateTicketInput = z.infer<typeof createTicketSchema>;
export type UpdateTicketStatusInput = z.infer<typeof updateTicketStatusSchema>;
export type TriageTicketInput = z.infer<typeof triageTicketSchema>;
export type AssignTicketInput = z.infer<typeof assignTicketSchema>;
export type ResolveTicketInput = z.infer<typeof resolveTicketSchema>;
export type ReopenTicketInput = z.infer<typeof reopenTicketSchema>;
export type UpdateTicketSlaInput = z.infer<typeof updateTicketSlaSchema>;
export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;
