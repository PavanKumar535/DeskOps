import prisma from "../lib/prisma";
import { Prisma } from "../generated/prisma/client";
import { TicketPriority } from "../generated/prisma/enums";
import {
  CreateRoutingRuleInput,
  DryRunRoutingInput,
  RoutingActions,
  RoutingCondition,
  RoutingConditionsGroup,
  UpdateRoutingRuleInput,
  routingActionsSchema,
  routingConditionsGroupSchema,
} from "../schemas/routing.schema";
import { createServiceError } from "./ticket.service";

export interface RoutingTicketContext {
  category?: string | null;
  priority: TicketPriority | string;
  propertyId?: string | null;
  propertyName?: string | null;
}

export interface EvaluatedRuleResult {
  ruleId: string;
  name: string;
  priority: number;
  matched: boolean;
  conditions: RoutingCondition[];
  actions: RoutingActions;
}

export interface RoutingEvaluationOutcome {
  matched: boolean;
  matchedRule: {
    id: string;
    name: string;
    priority: number;
    actions: RoutingActions;
    stopProcessing: boolean;
  } | null;
  proposedActions: RoutingActions | null;
  evaluatedCount: number;
  ruleResults: EvaluatedRuleResult[];
}

export function matchesRoutingCondition(
  condition: RoutingCondition,
  context: RoutingTicketContext
): boolean {
  let actualRaw = "";
  switch (condition.field) {
    case "category":
      actualRaw = context.category ?? "";
      break;
    case "priority":
      actualRaw = String(context.priority ?? "");
      break;
    case "propertyId":
      actualRaw = context.propertyId ?? "";
      break;
    case "propertyName":
      actualRaw = context.propertyName ?? "";
      break;
    default:
      return false;
  }

  const actual = actualRaw.trim().toLowerCase();
  const expected = condition.value.trim().toLowerCase();

  switch (condition.operator) {
    case "equals":
      return actual === expected;
    case "not_equals":
      return actual !== expected;
    case "contains":
      return expected.length > 0 && actual.includes(expected);
    default:
      return false;
  }
}

export function evaluateRuleSet(
  rules: Array<{
    id: string;
    name: string;
    priority: number;
    enabled: boolean;
    conditions: unknown;
    actions: unknown;
    stopProcessing: boolean;
  }>,
  context: RoutingTicketContext
): RoutingEvaluationOutcome {
  const ordered = [...rules]
    .filter((r) => r.enabled)
    .sort((a, b) => a.priority - b.priority);

  const ruleResults: EvaluatedRuleResult[] = [];
  let matchedRule: RoutingEvaluationOutcome["matchedRule"] = null;
  let proposedActions: RoutingActions | null = null;

  for (const rule of ordered) {
    const parsedCond = routingConditionsGroupSchema.safeParse(rule.conditions);
    const parsedAct = routingActionsSchema.safeParse(rule.actions);
    if (!parsedCond.success || !parsedAct.success) {
      continue;
    }

    const conditions = parsedCond.data.all;
    const actions = parsedAct.data;
    const matched = conditions.every((c) => matchesRoutingCondition(c, context));

    ruleResults.push({
      ruleId: rule.id,
      name: rule.name,
      priority: rule.priority,
      matched,
      conditions,
      actions,
    });

    if (matched && !matchedRule) {
      matchedRule = {
        id: rule.id,
        name: rule.name,
        priority: rule.priority,
        actions,
        stopProcessing: rule.stopProcessing,
      };
      proposedActions = actions;
      if (rule.stopProcessing) {
        break;
      }
    }
  }

  return {
    matched: Boolean(matchedRule),
    matchedRule,
    proposedActions,
    evaluatedCount: ruleResults.length,
    ruleResults,
  };
}

async function assertTeamBelongsToOrg(organisationId: string, teamId?: string) {
  if (!teamId) return;
  const team = await prisma.team.findUnique({
    where: { id_organisationId: { id: teamId, organisationId } },
    select: { id: true, isActive: true },
  });
  if (!team) {
    throw createServiceError("Target routing team not found in this organisation", 404);
  }
  if (!team.isActive) {
    throw createServiceError("Target routing team is inactive", 400);
  }
}

export async function listRoutingRules(organisationId: string) {
  return prisma.routingRule.findMany({
    where: { organisationId },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
  });
}

export async function createRoutingRule(
  organisationId: string,
  actorId: string,
  input: CreateRoutingRuleInput
) {
  await assertTeamBelongsToOrg(organisationId, input.actions.assignToTeamId);

  return prisma.$transaction(async (tx) => {
    const rule = await tx.routingRule.create({
      data: {
        organisationId,
        name: input.name,
        description: input.description ?? null,
        enabled: input.enabled,
        priority: input.priority,
        conditions: input.conditions as unknown as Prisma.InputJsonValue,
        actions: input.actions as unknown as Prisma.InputJsonValue,
        stopProcessing: input.stopProcessing,
      },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId,
        action: "ROUTING_RULE_CREATED",
        entityType: "RoutingRule",
        entityId: rule.id,
        newValues: {
          name: rule.name,
          priority: rule.priority,
          enabled: rule.enabled,
          conditions: rule.conditions,
          actions: rule.actions,
        },
      },
    });

    return rule;
  });
}

export async function updateRoutingRule(
  ruleId: string,
  organisationId: string,
  actorId: string,
  input: UpdateRoutingRuleInput
) {
  if (input.actions?.assignToTeamId) {
    await assertTeamBelongsToOrg(organisationId, input.actions.assignToTeamId);
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.routingRule.findUnique({
      where: { id_organisationId: { id: ruleId, organisationId } },
    });

    if (!existing) {
      throw createServiceError("Routing rule not found", 404);
    }

    const updated = await tx.routingRule.update({
      where: { id_organisationId: { id: ruleId, organisationId } },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description ?? null } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(input.conditions !== undefined
          ? { conditions: input.conditions as unknown as Prisma.InputJsonValue }
          : {}),
        ...(input.actions !== undefined
          ? { actions: input.actions as unknown as Prisma.InputJsonValue }
          : {}),
        ...(input.stopProcessing !== undefined ? { stopProcessing: input.stopProcessing } : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId,
        action: "ROUTING_RULE_UPDATED",
        entityType: "RoutingRule",
        entityId: ruleId,
        oldValues: {
          name: existing.name,
          priority: existing.priority,
          enabled: existing.enabled,
        },
        newValues: {
          name: updated.name,
          priority: updated.priority,
          enabled: updated.enabled,
        },
      },
    });

    return updated;
  });
}

export async function deleteRoutingRule(
  ruleId: string,
  organisationId: string,
  actorId: string
) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.routingRule.findUnique({
      where: { id_organisationId: { id: ruleId, organisationId } },
    });

    if (!existing) {
      throw createServiceError("Routing rule not found", 404);
    }

    await tx.routingRule.delete({
      where: { id_organisationId: { id: ruleId, organisationId } },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId,
        action: "ROUTING_RULE_DELETED",
        entityType: "RoutingRule",
        entityId: ruleId,
        oldValues: { name: existing.name, priority: existing.priority },
      },
    });

    return { deleted: true, id: ruleId };
  });
}

/**
 * FR-2.05 Dry-run evaluator: evaluates enabled rules in priority order
 * without mutating any ticket, team, or database record.
 */
export async function dryRunRoutingRules(
  organisationId: string,
  sample: DryRunRoutingInput
): Promise<RoutingEvaluationOutcome & { resolvedTeam: { id: string; name: string } | null }> {
  let propertyName = sample.propertyName ?? null;
  if (sample.propertyId) {
    const property = await prisma.property.findFirst({
      where: { id: sample.propertyId, organisationId },
      select: { id: true, name: true },
    });
    if (!property) {
      throw createServiceError("Property not found in organisation", 404);
    }
    propertyName = propertyName ?? property.name;
  }

  const rules = await prisma.routingRule.findMany({
    where: { organisationId, enabled: true },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
  });

  const outcome = evaluateRuleSet(rules, {
    category: sample.category,
    priority: sample.priority,
    propertyId: sample.propertyId ?? null,
    propertyName,
  });

  let resolvedTeam: { id: string; name: string } | null = null;
  if (outcome.proposedActions?.assignToTeamId) {
    resolvedTeam = await prisma.team.findUnique({
      where: {
        id_organisationId: {
          id: outcome.proposedActions.assignToTeamId,
          organisationId,
        },
      },
      select: { id: true, name: true },
    });
  }

  return {
    ...outcome,
    resolvedTeam,
  };
}

export async function matchRoutingRuleInTransaction(
  tx: Prisma.TransactionClient,
  organisationId: string,
  context: RoutingTicketContext
) {
  if (!tx.routingRule?.findMany) {
    return evaluateRuleSet([], context);
  }
  const rules = await tx.routingRule.findMany({
    where: { organisationId, enabled: true },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
  });

  return evaluateRuleSet(rules, context);
}
