import { z } from "zod";

export const createTeamSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Team name must be at least 2 characters")
    .max(100, "Team name cannot exceed 100 characters"),
  description: z.string().trim().max(500).optional(),
  defaultStrategy: z.enum(["MANUAL", "ROUND_ROBIN", "LEAST_LOADED"]).optional(),
});

export const addTeamMemberSchema = z.object({
  technicianId: z.string().uuid("Invalid technician user ID format"),
});

export const updateTeamMemberStatusSchema = z.object({
  isActive: z.boolean(),
});

export const updateTechnicianAvailabilitySchema = z
  .object({
    isActive: z.boolean().optional(),
    isAvailable: z.boolean().optional(),
  })
  .refine(
    (value) => value.isActive !== undefined || value.isAvailable !== undefined,
    {
      message: "At least one of isActive or isAvailable must be provided",
    }
  );

export type CreateTeamInput = z.infer<typeof createTeamSchema>;
export type AddTeamMemberInput = z.infer<typeof addTeamMemberSchema>;
export type UpdateTeamMemberStatusInput = z.infer<typeof updateTeamMemberStatusSchema>;
export type UpdateTechnicianAvailabilityInput = z.infer<
  typeof updateTechnicianAvailabilitySchema
>;
