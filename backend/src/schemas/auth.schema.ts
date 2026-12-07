import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().trim().email("Please provide a valid email address").transform((value) => value.toLowerCase()),
  password: z.string().min(1, "Password is required"),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const createInvitationSchema = z.object({
  email: z.string().trim().email("Please provide a valid email address").transform((value) => value.toLowerCase()),
  role: z.enum(["RESIDENT", "STAFF", "TECHNICIAN"]),
  unitId: z.string().uuid("Invalid unit ID").optional(),
}).refine((value) => value.role === "TECHNICIAN" || Boolean(value.unitId), {
  message: "A unit is required for resident and staff invitations",
  path: ["unitId"],
});

export const registrationSchema = z.object({
  invitationToken: z.string().min(32).max(256),
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email("Please provide a valid email address").transform((value) => value.toLowerCase()),
  password: z.string()
    .min(12, "Password must be at least 12 characters")
    .regex(/[a-z]/, "Password must include a lowercase letter")
    .regex(/[A-Z]/, "Password must include an uppercase letter")
    .regex(/[0-9]/, "Password must include a number")
    .regex(/[^A-Za-z0-9]/, "Password must include a symbol"),
  confirmPassword: z.string(),
}).refine((value) => value.password === value.confirmPassword, {
  message: "Passwords do not match",
  path: ["confirmPassword"],
});

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export type RegistrationInput = z.infer<typeof registrationSchema>;
