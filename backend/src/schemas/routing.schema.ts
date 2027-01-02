import { z } from "zod";

export const routingConditionSchema = z.object({
  field: z.enum(["category", "priority", "propertyId", "propertyName"]),
  operator: z.enum(["equals", "not_equals", "contains"]),
  value: z.string().trim().min(1, "Condition value is required").max(200),
});

export const routingConditionsGroupSchema = z.object({
  all: z
    .array(routingConditionSchema)
    .min(1, "At least one routing condition is required")
    .max(20, "Maximum 20 conditions per rule"),
});

export const routingActionsSchema = z
  .object({
    assignToTeamId: z.string().uuid("Invalid assignToTeamId UUID").optional(),
    assignmentStrategy: z.enum(["ROUND_ROBIN", "LEAST_LOADED"]).optional(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  })
  .refine(
    (a) => Boolean(a.assignToTeamId || a.priority),
    {
      message: "Routing rule actions must specify assignToTeamId and/or priority",
    }
  )
  .refine(
    (a) => !a.assignmentStrategy || Boolean(a.assignToTeamId),
    {
      message: "assignToTeamId is required when assignmentStrategy is specified",
      path: ["assignToTeamId"],
    }
  );

export const createRoutingRuleSchema = z.object({
  name: z.string().trim().min(2, "Rule name must be at least 2 characters").max(120),
  description: z.string().trim().max(500).optional(),
  enabled: z.boolean().optional().default(true),
  priority: z.number().int().min(1).max(10000).optional().default(1),
  conditions: routingConditionsGroupSchema,
  actions: routingActionsSchema,
  stopProcessing: z.boolean().optional().default(true),
});

export const updateRoutingRuleSchema = createRoutingRuleSchema.partial().refine(
  (data) => Object.keys(data).length > 0,
  { message: "At least one field must be provided for update" }
);

export const dryRunRoutingSchema = z.object({
  category: z.string().trim().max(120).optional().default("General"),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional().default("MEDIUM"),
  propertyId: z.string().uuid("Invalid propertyId").optional(),
  propertyName: z.string().trim().max(120).optional(),
  title: z.string().trim().max(200).optional(),
  description: z.string().trim().max(1000).optional(),
});

export type RoutingCondition = z.infer<typeof routingConditionSchema>;
export type RoutingConditionsGroup = z.infer<typeof routingConditionsGroupSchema>;
export type RoutingActions = z.infer<typeof routingActionsSchema>;
export type CreateRoutingRuleInput = z.infer<typeof createRoutingRuleSchema>;
export type UpdateRoutingRuleInput = z.infer<typeof updateRoutingRuleSchema>;
export type DryRunRoutingInput = z.infer<typeof dryRunRoutingSchema>;
