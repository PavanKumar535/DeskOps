import { z } from "zod";

export function isValidIanaTimezone(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 100) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

const optionalNullableText = (maxLength: number, label: string) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((value) => {
      if (value === undefined) return undefined;
      if (value === null) return null;
      const trimmed = value.trim();
      return trimmed.length === 0 ? null : trimmed;
    })
    .refine((value) => value === undefined || value === null || value.length <= maxLength, {
      message: `${label} cannot exceed ${maxLength} characters`,
    });

const optionalNullableEmail = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim().toLowerCase();
    return trimmed.length === 0 ? null : trimmed;
  })
  .refine(
    (value) =>
      value === undefined ||
      value === null ||
      (value.length <= 255 && z.string().email().safeParse(value).success),
    {
      message: "Please provide a valid contact email address",
    }
  );

const optionalNullablePhone = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  .refine(
    (value) => {
      if (value === undefined || value === null) return true;
      if (value.length < 7 || value.length > 30) return false;
      if (!/^[+]?[\d\s().-]+$/.test(value)) return false;
      return value.replace(/\D/g, "").length >= 7;
    },
    {
      message: "Contact phone must be 7-30 characters and contain a valid phone number",
    }
  );

const optionalNullableWebsite = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  .refine(
    (value) => {
      if (value === undefined || value === null) return true;
      if (value.length > 255) return false;
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    {
      message: "Website must be a valid http:// or https:// URL",
    }
  );

const timezoneSchema = z
  .string()
  .trim()
  .min(1, "Timezone is required")
  .max(100, "Timezone cannot exceed 100 characters")
  .refine(isValidIanaTimezone, {
    message: "Please provide a valid IANA timezone (e.g., UTC, Asia/Kolkata, America/New_York)",
  });

export const organisationNameSchema = z
  .string()
  .trim()
  .min(2, "Organisation name must be at least 2 characters")
  .max(120, "Organisation name cannot exceed 120 characters");

export const updateOrganisationSchema = z
  .object({
    name: organisationNameSchema.optional(),
    description: optionalNullableText(1000, "Description"),
    contactEmail: optionalNullableEmail,
    contactPhone: optionalNullablePhone,
    address: optionalNullableText(300, "Address"),
    website: optionalNullableWebsite,
    timezone: timezoneSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.name !== undefined ||
      value.description !== undefined ||
      value.contactEmail !== undefined ||
      value.contactPhone !== undefined ||
      value.address !== undefined ||
      value.website !== undefined ||
      value.timezone !== undefined,
    {
      message: "At least one organisation profile field must be provided",
    }
  );

export const organisationCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^ORG-[A-Z0-9-]{3,32}$/,
    "Organisation code must start with ORG- followed by 3-32 uppercase alphanumeric or hyphen characters"
  );

export const strongPasswordSchema = z
  .string()
  .min(12, "Password must be at least 12 characters")
  .regex(/[a-z]/, "Password must include a lowercase letter")
  .regex(/[A-Z]/, "Password must include an uppercase letter")
  .regex(/[0-9]/, "Password must include a number")
  .regex(/[^A-Za-z0-9]/, "Password must include a symbol");

export const provisionOrganisationSchema = z
  .object({
    name: organisationNameSchema,
    code: organisationCodeSchema.optional(),
    description: optionalNullableText(1000, "Description"),
    contactEmail: optionalNullableEmail,
    contactPhone: optionalNullablePhone,
    address: optionalNullableText(300, "Address"),
    website: optionalNullableWebsite,
    timezone: timezoneSchema.default("UTC"),
    initialProperty: z
      .object({
        name: z.string().trim().min(2).max(120),
        address: z.string().trim().min(2).max(300),
        unitNumber: z.string().trim().min(1).max(40).optional(),
      })
      .strict()
      .optional(),
    initialAdmin: z
      .object({
        name: z.string().trim().min(2).max(100),
        email: z
          .string()
          .trim()
          .email("Please provide a valid admin email address")
          .transform((value) => value.toLowerCase()),
        password: strongPasswordSchema,
      })
      .strict()
      .optional(),
    initialInvitation: z
      .object({
        email: z
          .string()
          .trim()
          .email("Please provide a valid invitation email address")
          .transform((value) => value.toLowerCase()),
        role: z.enum(["ORG_ADMIN", "STAFF", "TECHNICIAN", "RESIDENT"]).default("ORG_ADMIN"),
      })
      .strict()
      .optional(),
  })
  .strict();

export type UpdateOrganisationInput = z.infer<typeof updateOrganisationSchema>;
export type ProvisionOrganisationInput = z.infer<typeof provisionOrganisationSchema>;
