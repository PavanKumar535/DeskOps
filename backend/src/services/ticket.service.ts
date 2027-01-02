
import prisma from "../lib/prisma";
import { Prisma } from "../generated/prisma/client";
import {
  isValidTransition,
  getReopenWindowDurationMs,
  isReopenWindowActive,
} from "../lib/ticketStateMachine";
import {
  TicketStatus,
  TicketPriority,
  UserRole,
  AssignmentStrategy,
} from "../generated/prisma/enums";
import { AuthenticatedUser } from "../types/express";
import {
  AssignTicketInput,
  CreateTicketInput,
  DEFAULT_TICKET_PAGE_LIMIT,
  ListTicketsQuery,
  MAX_TICKET_PAGE_LIMIT,
} from "../schemas/ticket.schema";
import {
  calculateSlaDeadline,
  calculateSlaDeadlineForProperty,
  calculateBusinessSlaResumeWindow,
  isBusinessSlaWindow,
  getTicketSlaDisplayState,
  syncTicketSlaJobs,
} from "./sla.service";
import { getOptionalPropertyBusinessHoursConfig } from "./businessHours.service";
import { lockAndSelectTeamTechnician } from "./assignment.service";
import { matchRoutingRuleInTransaction } from "./routing.service";
import { issueSatisfactionSurveyForTicket } from "./survey.service";
import { dispatchUrgentOnCallPage, isInQuietHours } from "./oncall.service";

export interface ServiceError extends Error {
  statusCode: number;
}

export function createServiceError(
  message: string,
  statusCode: number
): ServiceError {
  const error = new Error(message) as ServiceError;
  error.statusCode = statusCode;
  return error;
}

/**
 * Gets the store/property assigned to a Store Manager.
 * STAFF users without a unit assignment are denied store access.
 */
export async function getUserStoreId(
  userId: string,
  organisationId: string
): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: {
      id_organisationId: {
        id: userId,
        organisationId,
      },
    },
    include: {
      unit: true,
    },
  });

  return user?.unit?.propertyId ?? null;
}

/**
 * Ensures a Store Manager can access only their own store's tickets.
 */
async function assertStoreAccess(
  ticket: { propertyId: string },
  actor: AuthenticatedUser,
  organisationId: string
): Promise<void> {
  if (actor.role !== UserRole.STAFF) return;

  const storeId = await getUserStoreId(actor.id, organisationId);

  if (!storeId || ticket.propertyId !== storeId) {
    throw createServiceError("Ticket not found", 404);
  }
}

function assertRole(actor: AuthenticatedUser, roles: UserRole[], action: string) {
  if (!roles.includes(actor.role as UserRole)) {
    throw createServiceError(`Forbidden: You do not have permission to ${action}`, 403);
  }
}

const STAFF_AND_ADMINS = [UserRole.STAFF, UserRole.ORG_ADMIN];
const ALL_TICKET_MANAGERS = [UserRole.STAFF, UserRole.ORG_ADMIN];

function assertCanWorkTicket(
  ticket: { assignedToId: string | null },
  actor: AuthenticatedUser
) {
  if (actor.role === UserRole.TECHNICIAN && ticket.assignedToId !== actor.id) {
    throw createServiceError("Ticket not found", 404);
  }
  assertRole(actor, [
    UserRole.STAFF,
    UserRole.ORG_ADMIN,
    UserRole.TECHNICIAN,
  ], "update this ticket");
}

/**
 * Creates a ticket and records its creation event.
 */
export async function createTicket(
  organisationId: string,
  actor: AuthenticatedUser,
  input: CreateTicketInput
) {
  assertRole(actor, [UserRole.RESIDENT, UserRole.STAFF, UserRole.ORG_ADMIN], "create tickets");

  const requestedStrategy = input.assignmentStrategy as AssignmentStrategy | undefined;
  const isAutoAssignOnCreate =
    requestedStrategy === AssignmentStrategy.ROUND_ROBIN ||
    requestedStrategy === AssignmentStrategy.LEAST_LOADED;

  if (isAutoAssignOnCreate) {
    assertRole(actor, ALL_TICKET_MANAGERS, "assign technicians");
    if (!input.teamId) {
      throw createServiceError(
        "teamId is required when automatic assignmentStrategy is specified",
        400
      );
    }
  }

  const createdTicket = await prisma.$transaction(async (tx) => {
    const property = await tx.property.findFirst({
      where: { id: input.propertyId, organisationId },
    });

    if (!property) {
      throw createServiceError("Property not found in organisation", 404);
    }

    const unit = await tx.unit.findFirst({
      where: {
        id: input.unitId,
        propertyId: input.propertyId,
        organisationId,
      },
    });

    if (!unit) {
      throw createServiceError("Unit not found in property", 404);
    }

    if (actor.role === UserRole.STAFF) {
      const storeId = await getUserStoreId(actor.id, organisationId);
      if (!storeId || input.propertyId !== storeId) {
        throw createServiceError(
          "Store managers can only create tickets for their own store",
          403
        );
      }
    }

    if (actor.role === UserRole.RESIDENT && (!actor.unitId || actor.unitId !== unit.id)) {
      throw createServiceError("Residents can only create tickets for their own unit", 403);
    }

    let validatedTeamId: string | null = null;
    let selectedTechnician: {
      technicianId: string;
      name: string;
      email: string;
    } | null = null;
    let activeTicketCount: number | undefined;

    if (input.teamId) {
      if (isAutoAssignOnCreate) {
        const selection = await lockAndSelectTeamTechnician(
          tx,
          organisationId,
          input.teamId,
          requestedStrategy as "ROUND_ROBIN" | "LEAST_LOADED"
        );
        validatedTeamId = selection.team.id;
        selectedTechnician = selection.selected;
        activeTicketCount = selection.activeTicketCount;
      } else {
        const team = await tx.team.findUnique({
          where: {
            id_organisationId: { id: input.teamId, organisationId },
          },
          select: { id: true, isActive: true },
        });
        if (!team) {
          throw createServiceError("Team not found in this organisation", 404);
        }
        if (!team.isActive) {
          throw createServiceError("Selected team is inactive", 400);
        }
        validatedTeamId = team.id;
      }
    }

    let priority =
      (input.priority as TicketPriority) || TicketPriority.MEDIUM;
    let matchedRoutingRule: { id: string; name: string } | null = null;

    // FR-2.04: Evaluate JSON routing rules when caller did not explicitly specify team/strategy
    if (!input.teamId && !requestedStrategy) {
      const routingOutcome = await matchRoutingRuleInTransaction(tx, organisationId, {
        category: input.category || "General",
        priority,
        propertyId: input.propertyId,
        propertyName: property.name,
      });

      if (routingOutcome.matched && routingOutcome.matchedRule && routingOutcome.proposedActions) {
        matchedRoutingRule = {
          id: routingOutcome.matchedRule.id,
          name: routingOutcome.matchedRule.name,
        };
        if (routingOutcome.proposedActions.priority) {
          priority = routingOutcome.proposedActions.priority as TicketPriority;
        }
        if (routingOutcome.proposedActions.assignToTeamId) {
          const teamStrategy =
            routingOutcome.proposedActions.assignmentStrategy ?? "ROUND_ROBIN";
          try {
            const selection = await lockAndSelectTeamTechnician(
              tx,
              organisationId,
              routingOutcome.proposedActions.assignToTeamId,
              teamStrategy
            );
            validatedTeamId = selection.team.id;
            selectedTechnician = selection.selected;
            activeTicketCount = selection.activeTicketCount;
          } catch {
            // Keep ticket creation resilient if matched team currently has no eligible technicians
            validatedTeamId = routingOutcome.proposedActions.assignToTeamId;
          }
        }
      }
    }

    const now = new Date();
    const quietHours = isInQuietHours(now, property.timezone);
    const slaDeadline = await calculateSlaDeadlineForProperty(now, priority, input.propertyId, organisationId);
    const initialStatus = selectedTechnician
      ? TicketStatus.ASSIGNED
      : TicketStatus.NEW;

    const ticket = await tx.ticket.create({
      data: {
        title: input.title,
        description: input.description,
        priority,
        category: input.category || "General",
        status: initialStatus,
        organisationId,
        propertyId: input.propertyId,
        unitId: input.unitId,
        teamId: validatedTeamId,
        assignedToId: selectedTechnician?.technicianId ?? null,
        createdById: actor.id,
        slaStartedAt: now,
        slaDeadline,
        slaVersion: 1,
      },
      include: {
        property: true,
        unit: true,
        team: {
          select: { id: true, name: true },
        },
        creator: {
          select: { id: true, name: true, email: true, role: true },
        },
        assignedTo: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
    });

    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId: ticket.id,
        actorId: actor.id,
        eventType: "TICKET_CREATED",
        newStatus: TicketStatus.NEW,
        description: `Ticket created by ${actor.name} (${actor.email})`,
        metadata: {
          slaDeadline: slaDeadline.toISOString(),
          slaVersion: 1,
          ...(validatedTeamId ? { teamId: validatedTeamId } : {}),
          ...(quietHours && priority !== TicketPriority.URGENT
            ? { quietHoursDeferred: true, propertyTimezone: property.timezone }
            : {}),
        },
      },
    });

    if (matchedRoutingRule) {
      await tx.ticketEvent.create({
        data: {
          organisationId,
          ticketId: ticket.id,
          actorId: actor.id,
          eventType: "ROUTING_RULE_MATCHED",
          description: `Auto-routed by rule "${matchedRoutingRule.name}"`,
          metadata: {
            ruleId: matchedRoutingRule.id,
            ruleName: matchedRoutingRule.name,
            teamId: validatedTeamId,
            priority,
          },
        },
      });
    }

    if (selectedTechnician && (requestedStrategy || matchedRoutingRule)) {
      const effectiveStrategy = requestedStrategy ?? "ROUTING_RULE";
      await tx.ticketEvent.create({
        data: {
          organisationId,
          ticketId: ticket.id,
          actorId: actor.id,
          eventType: "TICKET_ASSIGNED",
          previousStatus: TicketStatus.NEW,
          newStatus: TicketStatus.ASSIGNED,
          description: `Ticket auto-assigned (${effectiveStrategy}) to ${selectedTechnician.name} (${selectedTechnician.email})`,
          metadata: {
            strategy: effectiveStrategy,
            teamId: validatedTeamId,
            technicianId: selectedTechnician.technicianId,
            ...(activeTicketCount !== undefined ? { activeTicketCount } : {}),
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organisationId,
          actorId: actor.id,
          action: "TICKET_AUTO_ASSIGNED",
          entityType: "Ticket",
          entityId: ticket.id,
          newValues: {
            strategy: effectiveStrategy,
            teamId: validatedTeamId,
            assignedToId: selectedTechnician.technicianId,
            ...(activeTicketCount !== undefined ? { activeTicketCount } : {}),
          },
        },
      });
    }

    return { ticket, quietHours, propertyTimezone: property.timezone, createdAt: now };
  });

  await syncTicketSlaJobs(createdTicket.ticket);

  // CR-2: Urgent tickets raised between 22:00 and 07:00 page the on-call technician
  if (
    createdTicket.ticket.priority === TicketPriority.URGENT &&
    createdTicket.quietHours
  ) {
    await dispatchUrgentOnCallPage({
      ticketId: createdTicket.ticket.id,
      organisationId,
      windowTimezone: createdTicket.propertyTimezone,
      raisedAtIso: createdTicket.createdAt.toISOString(),
    });
  }

  return createdTicket.ticket;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TicketPagination {
  limit: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export function encodeTicketCursor(ticket: { createdAt: Date | string; id: string }): string {
  const createdAtIso =
    ticket.createdAt instanceof Date
      ? ticket.createdAt.toISOString()
      : new Date(ticket.createdAt).toISOString();
  return Buffer.from(JSON.stringify({ createdAt: createdAtIso, id: ticket.id }), "utf8").toString(
    "base64url"
  );
}

export function decodeTicketCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = JSON.parse(raw) as { createdAt?: unknown; id?: unknown };

    if (
      typeof parsed?.createdAt !== "string" ||
      typeof parsed?.id !== "string" ||
      !UUID_REGEX.test(parsed.id)
    ) {
      throw new Error("Invalid cursor shape");
    }

    const createdAt = new Date(parsed.createdAt);
    if (Number.isNaN(createdAt.getTime())) {
      throw new Error("Invalid cursor date");
    }

    return { createdAt, id: parsed.id };
  } catch {
    throw createServiceError("Invalid pagination cursor", 400);
  }
}

/**
 * Lists tickets according to organisation, user role, filters, and cursor pagination.
 */
export async function getTickets(
  organisationId: string,
  user: AuthenticatedUser,
  query: Partial<ListTicketsQuery> = {}
) {
  const rawLimit = query.limit ?? DEFAULT_TICKET_PAGE_LIMIT;
  const limit = Math.min(Math.max(1, Math.floor(rawLimit)), MAX_TICKET_PAGE_LIMIT);
  const sortOrder: "asc" | "desc" = query.sortOrder === "asc" ? "asc" : "desc";

  const conditions: Prisma.Sql[] = [
    Prisma.sql`t."organisationId" = ${organisationId}`,
  ];

  if (user.role === UserRole.STAFF) {
    const storeId = await getUserStoreId(user.id, organisationId);

    if (!storeId) {
      throw createServiceError(
        "Forbidden: Store Manager is not assigned to a store",
        403
      );
    }

    conditions.push(Prisma.sql`t."propertyId" = ${storeId}`);
  } else if (user.role === UserRole.RESIDENT) {
    conditions.push(Prisma.sql`t."createdById" = ${user.id}`);
  } else if (user.role === UserRole.TECHNICIAN) {
    conditions.push(Prisma.sql`t."assignedToId" = ${user.id}`);
  }

  if (query.status) {
    conditions.push(Prisma.sql`t."status" = ${query.status}::"TicketStatus"`);
  }

  if (query.priority) {
    conditions.push(Prisma.sql`t."priority" = ${query.priority}::"TicketPriority"`);
  }

  if (query.search) {
    const search = query.search.trim();
    if (search) {
      const pattern = `%${search}%`;
      if (UUID_REGEX.test(search)) {
        conditions.push(
          Prisma.sql`(t."title" ILIKE ${pattern} OR t."description" ILIKE ${pattern} OR p."name" ILIKE ${pattern} OR a."name" ILIKE ${pattern} OR t."id" = ${search})`
        );
      } else {
        conditions.push(
          Prisma.sql`(t."title" ILIKE ${pattern} OR t."description" ILIKE ${pattern} OR p."name" ILIKE ${pattern} OR a."name" ILIKE ${pattern})`
        );
      }
    }
  }

  if (query.cursor) {
    const decoded = decodeTicketCursor(query.cursor);
    if (sortOrder === "asc") {
      conditions.push(
        Prisma.sql`(t."createdAt" > ${decoded.createdAt} OR (t."createdAt" = ${decoded.createdAt} AND t."id" > ${decoded.id}))`
      );
    } else {
      conditions.push(
        Prisma.sql`(t."createdAt" < ${decoded.createdAt} OR (t."createdAt" = ${decoded.createdAt} AND t."id" < ${decoded.id}))`
      );
    }
  }

  const orderBySql =
    sortOrder === "asc"
      ? Prisma.sql`ORDER BY t."createdAt" ASC, t."id" ASC`
      : Prisma.sql`ORDER BY t."createdAt" DESC, t."id" DESC`;

  const rawRows = await prisma.$queryRaw<Array<Record<string, any>>>(Prisma.sql`
    SELECT
      t."id",
      t."organisationId",
      t."title",
      t."description",
      t."status"::text AS "status",
      t."priority"::text AS "priority",
      t."category",
      t."propertyId",
      t."unitId",
      t."teamId",
      t."createdById",
      t."assignedToId",
      t."mergedIntoId",
      t."resolvedAt",
      t."closedAt",
      t."reopenUntil",
      t."slaStartedAt",
      t."slaDeadline",
      t."slaPausedAt",
      t."slaWarningSentAt",
      t."slaEscalatedAt",
      t."slaVersion",
      t."createdAt",
      t."updatedAt",
      p."name" AS "property_name",
      p."address" AS "property_address",
      u."unitNumber" AS "unit_unitNumber",
      tm."name" AS "team_name",
      c."name" AS "creator_name",
      c."email" AS "creator_email",
      c."role"::text AS "creator_role",
      a."name" AS "assigned_name",
      a."email" AS "assigned_email",
      a."role"::text AS "assigned_role"
    FROM "Ticket" t
    INNER JOIN "Property" p
      ON p."id" = t."propertyId" AND p."organisationId" = t."organisationId"
    INNER JOIN "Unit" u
      ON u."id" = t."unitId" AND u."organisationId" = t."organisationId"
    LEFT JOIN "Team" tm
      ON tm."id" = t."teamId" AND tm."organisationId" = t."organisationId"
    INNER JOIN "User" c
      ON c."id" = t."createdById" AND c."organisationId" = t."organisationId"
    LEFT JOIN "User" a
      ON a."id" = t."assignedToId" AND a."organisationId" = t."organisationId"
    WHERE ${Prisma.join(conditions, " AND ")}
    ${orderBySql}
    LIMIT ${limit + 1}
  `);

  const hasMore = rawRows.length > limit;
  const pageRows = hasMore ? rawRows.slice(0, limit) : rawRows;
  const tickets = pageRows.map((row) => ({
    id: row.id,
    organisationId: row.organisationId,
    title: row.title,
    description: row.description,
    status: row.status as TicketStatus,
    priority: row.priority as TicketPriority,
    category: row.category,
    propertyId: row.propertyId,
    unitId: row.unitId,
    teamId: row.teamId,
    createdById: row.createdById,
    assignedToId: row.assignedToId,
    mergedIntoId: row.mergedIntoId,
    resolvedAt: row.resolvedAt,
    closedAt: row.closedAt,
    reopenUntil: row.reopenUntil,
    slaStartedAt: row.slaStartedAt,
    slaDeadline: row.slaDeadline,
    slaPausedAt: row.slaPausedAt,
    slaWarningSentAt: row.slaWarningSentAt,
    slaEscalatedAt: row.slaEscalatedAt,
    slaVersion: row.slaVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    property: {
      id: row.propertyId,
      name: row.property_name,
      address: row.property_address,
    },
    unit: {
      id: row.unitId,
      unitNumber: row.unit_unitNumber,
    },
    team: row.teamId ? { id: row.teamId, name: row.team_name } : null,
    creator: {
      id: row.createdById,
      name: row.creator_name,
      email: row.creator_email,
      role: row.creator_role,
    },
    assignedTo: row.assignedToId
      ? {
          id: row.assignedToId,
          name: row.assigned_name,
          email: row.assigned_email,
          role: row.assigned_role,
        }
      : null,
  }));

  const lastTicket = tickets[tickets.length - 1];
  const nextCursor =
    hasMore && lastTicket ? encodeTicketCursor(lastTicket) : null;

  return {
    tickets,
    pagination: {
      limit,
      hasMore,
      nextCursor,
    } satisfies TicketPagination,
  };
}

/**
 * Gets one ticket with its event history.
 */

export async function getTicketById(
  ticketId: string,
  organisationId: string,
  user: AuthenticatedUser
) {
  const rows = await prisma.$queryRaw<Array<Record<string, any>>>(Prisma.sql`
    SELECT
      t."id",
      t."organisationId",
      t."title",
      t."description",
      t."status"::text AS "status",
      t."priority"::text AS "priority",
      t."category",
      t."propertyId",
      t."unitId",
      t."createdById",
      t."assignedToId",
      t."teamId",
      t."replyToken",
      t."mergedIntoId",
      t."resolvedAt",
      t."closedAt",
      t."reopenUntil",
      t."slaStartedAt",
      t."slaDeadline",
      t."slaPausedAt",
      t."slaWarningSentAt",
      t."slaEscalatedAt",
      t."slaVersion",
      t."createdAt",
      t."updatedAt",
      json_build_object(
        'id', p."id",
        'name', p."name",
        'address', p."address",
        'organisationId', p."organisationId",
        'timezone', p."timezone",
        'businessStartMinute', p."businessStartMinute",
        'businessEndMinute', p."businessEndMinute",
        'workingDays', p."workingDays",
        'createdAt', p."createdAt",
        'updatedAt', p."updatedAt"
      ) AS "property",
      json_build_object(
        'id', u."id",
        'unitNumber', u."unitNumber",
        'propertyId', u."propertyId",
        'organisationId', u."organisationId",
        'createdAt', u."createdAt",
        'updatedAt', u."updatedAt"
      ) AS "unit",
      CASE
        WHEN tm."id" IS NULL THEN NULL
        ELSE json_build_object('id', tm."id", 'name', tm."name")
      END AS "team",
      json_build_object(
        'id', c."id",
        'name', c."name",
        'email', c."email",
        'role', c."role"::text
      ) AS "creator",
      CASE
        WHEN a."id" IS NULL THEN NULL
        ELSE json_build_object(
          'id', a."id",
          'name', a."name",
          'email', a."email",
          'role', a."role"::text
        )
      END AS "assignedTo",
      COALESCE((
        SELECT json_agg(ev ORDER BY ev."createdAt" ASC)
        FROM (
          SELECT
            e."id",
            e."organisationId",
            e."ticketId",
            e."actorId",
            e."eventType",
            e."previousStatus"::text AS "previousStatus",
            e."newStatus"::text AS "newStatus",
            e."description",
            e."metadata",
            e."createdAt",
            CASE
              WHEN ea."id" IS NULL THEN NULL
              ELSE json_build_object(
                'id', ea."id",
                'name', ea."name",
                'email', ea."email",
                'role', ea."role"::text
              )
            END AS "actor"
          FROM "TicketEvent" e
          LEFT JOIN "User" ea
            ON ea."id" = e."actorId" AND ea."organisationId" = e."organisationId"
          WHERE e."ticketId" = t."id" AND e."organisationId" = t."organisationId"
        ) ev
      ), '[]'::json) AS "events",
      COALESCE((
        SELECT json_agg(att ORDER BY att."createdAt" DESC)
        FROM (
          SELECT
            at."id",
            at."fileName",
            at."contentType",
            at."fileSize",
            at."status"::text AS "status",
            at."createdAt",
            json_build_object('id', au."id", 'name', au."name") AS "uploadedBy"
          FROM "Attachment" at
          INNER JOIN "User" au
            ON au."id" = at."uploadedById" AND au."organisationId" = at."organisationId"
          WHERE at."ticketId" = t."id" AND at."organisationId" = t."organisationId"
        ) att
      ), '[]'::json) AS "attachments"
    FROM "Ticket" t
    INNER JOIN "Property" p
      ON p."id" = t."propertyId" AND p."organisationId" = t."organisationId"
    INNER JOIN "Unit" u
      ON u."id" = t."unitId" AND u."organisationId" = t."organisationId"
    LEFT JOIN "Team" tm
      ON tm."id" = t."teamId" AND tm."organisationId" = t."organisationId"
    INNER JOIN "User" c
      ON c."id" = t."createdById" AND c."organisationId" = t."organisationId"
    LEFT JOIN "User" a
      ON a."id" = t."assignedToId" AND a."organisationId" = t."organisationId"
    WHERE t."id" = ${ticketId} AND t."organisationId" = ${organisationId}
    LIMIT 1
  `);

  const ticket = rows[0] as any;
  if (!ticket) {
    throw createServiceError("Ticket not found", 404);
  }

  await assertStoreAccess(ticket, user, organisationId);

  if (
    user.role === UserRole.RESIDENT && ticket.createdById !== user.id
  ) {
    throw createServiceError("Ticket not found", 404);
  }

  if (user.role === UserRole.TECHNICIAN && ticket.assignedToId !== user.id) {
    throw createServiceError("Ticket not found", 404);
  }

  return { ...ticket, ...await getTicketSlaDisplayState(ticket) };
}

/**
 * Moves a NEW ticket to TRIAGED.
 */
export async function triageTicket(
  ticketId: string,
  organisationId: string,
  actor: AuthenticatedUser,
  data?: { priority?: string; category?: string }
) {
  assertRole(actor, ALL_TICKET_MANAGERS, "triage tickets");
  const { updated, previousSlaVersion, slaChanged } = await prisma.$transaction(async (tx) => {
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, organisationId },
    });

    if (!ticket) {
      throw createServiceError("Ticket not found", 404);
    }

    await assertStoreAccess(ticket, actor, organisationId);

    if (!isValidTransition(ticket.status, TicketStatus.TRIAGED)) {
      throw createServiceError(
        `Cannot triage ticket in status ${ticket.status}. Must be NEW.`,
        400
      );
    }

    const updateData: any = {
      status: TicketStatus.TRIAGED,
    };

    if (ticket.status === TicketStatus.REOPENED) {
      updateData.assignedToId = null;
    }

    let priorityChanged = false;
    if (data?.priority) {
      updateData.priority = data.priority as TicketPriority;
      priorityChanged = data.priority !== ticket.priority;
    }

    if (data?.category) {
      updateData.category = data.category;
    }

    const shouldUpdateSla =
      priorityChanged ||
      !ticket.slaDeadline ||
      ticket.status === TicketStatus.REOPENED;
    if (shouldUpdateSla) {
      const effectivePriority = (updateData.priority ?? ticket.priority) as TicketPriority;
      const slaStartedAt =
        ticket.status === TicketStatus.REOPENED
          ? new Date()
          : (ticket.slaStartedAt ?? ticket.createdAt);
      updateData.slaStartedAt = slaStartedAt;
      updateData.slaDeadline = await calculateSlaDeadlineForProperty(slaStartedAt, effectivePriority, ticket.propertyId, organisationId);
      updateData.slaWarningSentAt = null;
      updateData.slaEscalatedAt = null;
      updateData.slaVersion = ticket.slaVersion + 1;
    }

    const changed = await tx.ticket.updateMany({
      where: {
        id: ticketId,
        organisationId,
        status: ticket.status,
        assignedToId: ticket.assignedToId,
        slaVersion: ticket.slaVersion,
      },
      data: updateData,
    });
    if (!changed.count) {
      throw createServiceError("Ticket changed while triaging. Refresh and try again.", 409);
    }
    const updatedTicket = await tx.ticket.findUniqueOrThrow({
      where: { id_organisationId: { id: ticketId, organisationId } },
      include: { property: true, unit: true, creator: true, assignedTo: true },
    });

    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId,
        actorId: actor.id,
        eventType: "TICKET_TRIAGED",
        previousStatus: ticket.status,
        newStatus: TicketStatus.TRIAGED,
        description: `Ticket triaged by ${actor.name}`,
      },
    });

    return {
      updated: updatedTicket,
      previousSlaVersion: ticket.slaVersion,
      slaChanged: shouldUpdateSla,
    };
  });

  if (slaChanged) {
    await syncTicketSlaJobs(updated, { previousSlaVersion });
  }

  return updated;
}

/**
 * Assigns a ticket to a technician.
 * The conditional update prevents duplicate assignments.
 */
export async function assignTicket(
  ticketId: string,
  organisationId: string,
  assignmentInput: string | AssignTicketInput,
  actor: AuthenticatedUser
) {
  assertRole(actor, ALL_TICKET_MANAGERS, "assign technicians");

  const normalizedInput: AssignTicketInput =
    typeof assignmentInput === "string"
      ? { technicianId: assignmentInput, strategy: "MANUAL" }
      : assignmentInput;

  const strategy: AssignmentStrategy =
    (normalizedInput.strategy as AssignmentStrategy | undefined) ??
    (normalizedInput.technicianId
      ? AssignmentStrategy.MANUAL
      : ("" as AssignmentStrategy));

  if (
    strategy !== AssignmentStrategy.MANUAL &&
    strategy !== AssignmentStrategy.ROUND_ROBIN &&
    strategy !== AssignmentStrategy.LEAST_LOADED
  ) {
    throw createServiceError("Invalid assignment strategy", 400);
  }

  return prisma.$transaction(async (tx) => {
    // Check tenant-scoped ticket existence first to avoid leaking technician details.
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, organisationId },
    });

    if (!ticket) {
      throw createServiceError("Ticket not found", 404);
    }

    await assertStoreAccess(ticket, actor, organisationId);

    const isReassignment = ticket.assignedToId !== null;
    const canAssign = ticket.status === TicketStatus.TRIAGED && !isReassignment;
    const reassignableStatuses: TicketStatus[] = [
      TicketStatus.ASSIGNED,
      TicketStatus.IN_PROGRESS,
      TicketStatus.ON_HOLD,
    ];
    const canReassign = isReassignment && reassignableStatuses.includes(ticket.status);

    if (!canAssign && !canReassign) {
      throw createServiceError(
        `Cannot assign ticket in status ${ticket.status}. Ticket must be TRIAGED or already assigned and active.`,
        400
      );
    }

    if (
      ticket.teamId &&
      normalizedInput.teamId &&
      ticket.teamId !== normalizedInput.teamId
    ) {
      throw createServiceError(
        "Cross-team assignment is not allowed: ticket belongs to another team",
        400
      );
    }

    const effectiveTeamId = ticket.teamId ?? normalizedInput.teamId ?? null;

    let selectedTechnicianId: string;
    let selectedTechnicianName: string;
    let selectedTechnicianEmail: string;
    let activeTicketCount: number | undefined;

    if (strategy === AssignmentStrategy.MANUAL) {
      const technicianId = normalizedInput.technicianId;
      if (!technicianId) {
        throw createServiceError("technicianId is required for MANUAL assignment", 400);
      }

      // Treat a duplicate assignment to the current technician as a conflict,
      // rather than recording it as a successful reassignment. This also makes
      // parallel retries of the same initial assignment idempotently conflict.
      if (ticket.assignedToId === technicianId) {
        throw createServiceError("Ticket is already assigned to this technician.", 409);
      }

      const technician = await tx.user.findUnique({
        where: {
          id_organisationId: {
            id: technicianId,
            organisationId,
          },
        },
      });

      if (!technician || technician.role !== UserRole.TECHNICIAN) {
        throw createServiceError(
          "Technician not found in this organisation",
          404
        );
      }

      if (technician.isActive === false || technician.isAvailable === false) {
        throw createServiceError(
          "Technician is inactive or unavailable",
          400
        );
      }

      if (effectiveTeamId) {
        const team = await tx.team.findUnique({
          where: {
            id_organisationId: { id: effectiveTeamId, organisationId },
          },
          select: { id: true, isActive: true },
        });

        if (!team) {
          throw createServiceError("Team not found in this organisation", 404);
        }

        if (!team.isActive) {
          throw createServiceError("Selected team is inactive", 400);
        }

        const membership = await tx.teamMember.findFirst({
          where: {
            organisationId,
            teamId: effectiveTeamId,
            technicianId,
            isActive: true,
          },
        });

        if (!membership) {
          throw createServiceError(
            "Cross-team assignment is not allowed: technician is not an active member of the selected team",
            400
          );
        }
      }

      selectedTechnicianId = technician.id;
      selectedTechnicianName = technician.name;
      selectedTechnicianEmail = technician.email;
    } else {
      if (!effectiveTeamId) {
        throw createServiceError(
          "Team ID is required for automatic assignment",
          400
        );
      }

      const selection = await lockAndSelectTeamTechnician(
        tx,
        organisationId,
        effectiveTeamId,
        strategy as "ROUND_ROBIN" | "LEAST_LOADED",
        {
          excludeTechnicianId: isReassignment
            ? (ticket.assignedToId ?? undefined)
            : undefined,
        }
      );

      selectedTechnicianId = selection.selected.technicianId;
      selectedTechnicianName = selection.selected.name;
      selectedTechnicianEmail = selection.selected.email;
      activeTicketCount = selection.activeTicketCount;
    }

    const result = await tx.ticket.updateMany({
      where: {
        id: ticketId,
        organisationId,
        status: ticket.status,
        assignedToId: ticket.assignedToId,
        teamId: ticket.teamId,
      },
      data: {
        assignedToId: selectedTechnicianId,
        ...(effectiveTeamId ? { teamId: effectiveTeamId } : {}),
        ...(canAssign ? { status: TicketStatus.ASSIGNED } : {}),
      },
    });

    if (result.count === 0) {
      const current = await tx.ticket.findFirst({
        where: { id: ticketId, organisationId },
      });

      if (!current) {
        throw createServiceError("Ticket not found", 404);
      }

      throw createServiceError("Ticket changed while assigning. Refresh and try again.", 409);
    }

    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId,
        actorId: actor.id,
        eventType: isReassignment ? "TICKET_REASSIGNED" : "TICKET_ASSIGNED",
        previousStatus: ticket.status,
        newStatus: canAssign ? TicketStatus.ASSIGNED : ticket.status,
        description: isReassignment
          ? `Ticket reassigned (${strategy}) from ${ticket.assignedToId} to ${selectedTechnicianName} (${selectedTechnicianEmail})`
          : `Ticket assigned (${strategy}) to ${selectedTechnicianName} (${selectedTechnicianEmail})`,
        metadata: {
          strategy,
          teamId: effectiveTeamId,
          technicianId: selectedTechnicianId,
          ...(activeTicketCount !== undefined ? { activeTicketCount } : {}),
        },
      },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId: actor.id,
        action: isReassignment ? "TICKET_REASSIGNED" : "TICKET_ASSIGNED",
        entityType: "Ticket",
        entityId: ticketId,
        oldValues: {
          assignedToId: ticket.assignedToId,
          teamId: ticket.teamId,
          status: ticket.status,
        },
        newValues: {
          assignedToId: selectedTechnicianId,
          teamId: effectiveTeamId,
          status: canAssign ? TicketStatus.ASSIGNED : ticket.status,
          strategy,
          ...(activeTicketCount !== undefined ? { activeTicketCount } : {}),
        },
      },
    });

    return tx.ticket.findUniqueOrThrow({
      where: { id_organisationId: { id: ticketId, organisationId } },
      include: {
        property: true,
        unit: true,
        team: {
          select: { id: true, name: true },
        },
        creator: true,
        assignedTo: true,
      },
    });
  });
}

/**
 * Resolves an IN_PROGRESS ticket and sets its reopening deadline.
 */
export async function resolveTicket(
  ticketId: string,
  organisationId: string,
  actor: AuthenticatedUser,
  resolutionNotes?: string
) {
  const { updated, previousSlaVersion } = await prisma.$transaction(async (tx) => {
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, organisationId },
    });

    if (!ticket) {
      throw createServiceError("Ticket not found", 404);
    }

    await assertStoreAccess(ticket, actor, organisationId);
    assertCanWorkTicket(ticket, actor);

    if (!isValidTransition(ticket.status, TicketStatus.RESOLVED)) {
      throw createServiceError(
        `Cannot resolve ticket in status ${ticket.status}. Must be IN_PROGRESS.`,
        400
      );
    }

    const now = new Date();
    const reopenUntil = new Date(
      now.getTime() + getReopenWindowDurationMs()
    );

    const changed = await tx.ticket.updateMany({
      where: {
        id: ticketId,
        organisationId,
        status: ticket.status,
        assignedToId: ticket.assignedToId,
        slaVersion: ticket.slaVersion,
      },
      data: {
        status: TicketStatus.RESOLVED,
        resolvedAt: now,
        reopenUntil,
        slaPausedAt: null,
        slaVersion: ticket.slaVersion + 1,
      },
    });

    if (changed.count === 0) {
      throw createServiceError("Ticket changed while resolving. Refresh and try again.", 409);
    }

    const updatedTicket = await tx.ticket.findUniqueOrThrow({
      where: { id_organisationId: { id: ticketId, organisationId } },
      include: { property: true, unit: true, creator: true, assignedTo: true },
    });

    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId,
        actorId: actor.id,
        eventType: "TICKET_RESOLVED",
        previousStatus: ticket.status,
        newStatus: TicketStatus.RESOLVED,
        description: resolutionNotes
          ? `Ticket resolved: ${resolutionNotes}`
          : "Ticket marked as resolved",
      },
    });

    return {
      updated: updatedTicket,
      previousSlaVersion: ticket.slaVersion,
    };
  });

  await syncTicketSlaJobs(updated, {
    cancelOnly: true,
    previousSlaVersion,
  });

  let surveyToken: string | null = null;
  try {
    const issued = await issueSatisfactionSurveyForTicket({
      ticketId: updated.id,
      organisationId,
      recipientId: updated.createdById,
    });
    surveyToken = issued.token;
  } catch (err: any) {
    console.warn("[Survey] Failed to issue satisfaction survey:", err?.message || err);
  }

  return {
    ...updated,
    ...(surveyToken ? { surveyToken } : {}),
  };
}

/**
 * Closes a RESOLVED ticket.
 * STAFF can close only their own store's tickets.
 * ORG_ADMIN can close tickets across the organisation.
 */
export async function closeTicket(
  ticketId: string,
  organisationId: string,
  actor: AuthenticatedUser
) {
  if (
    actor.role !== UserRole.ORG_ADMIN &&
    actor.role !== UserRole.STAFF
  ) {
    throw createServiceError(
      "Forbidden: You do not have permission to close tickets",
      403
    );
  }

  const { updated, previousSlaVersion } = await prisma.$transaction(async (tx) => {
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, organisationId },
    });

    if (!ticket) {
      throw createServiceError("Ticket not found", 404);
    }

    // Unlike general ticket reads, closing across stores is an explicit
    // authorization failure for STAFF, not a hidden 404.
    if (actor.role === UserRole.STAFF) {
      const storeId = await getUserStoreId(actor.id, organisationId);
      if (!storeId || ticket.propertyId !== storeId) {
        throw createServiceError(
          "Store managers can only close tickets for their own store",
          403
        );
      }
    }

    if (!isValidTransition(ticket.status, TicketStatus.CLOSED)) {
      throw createServiceError(
        `Cannot close ticket in status ${ticket.status}. Must be RESOLVED.`,
        400
      );
    }

    const now = new Date();
    const reopenUntil =
      ticket.reopenUntil ||
      new Date(now.getTime() + getReopenWindowDurationMs());

    const changed = await tx.ticket.updateMany({
      where: {
        id: ticketId,
        organisationId,
        status: ticket.status,
        assignedToId: ticket.assignedToId,
        slaVersion: ticket.slaVersion,
      },
      data: {
        status: TicketStatus.CLOSED,
        closedAt: now,
        reopenUntil,
        slaPausedAt: null,
        slaVersion: ticket.slaVersion + 1,
      },
    });
    if (!changed.count) {
      throw createServiceError("Ticket changed while closing. Refresh and try again.", 409);
    }
    const updatedTicket = await tx.ticket.findUniqueOrThrow({
      where: { id_organisationId: { id: ticketId, organisationId } },
      include: { property: true, unit: true, creator: true, assignedTo: true },
    });

    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId,
        actorId: actor.id,
        eventType: "TICKET_CLOSED",
        previousStatus: ticket.status,
        newStatus: TicketStatus.CLOSED,
        description: `Ticket closed by ${actor.name} (${actor.role})`,
      },
    });

    return {
      updated: updatedTicket,
      previousSlaVersion: ticket.slaVersion,
    };
  });

  await syncTicketSlaJobs(updated, {
    cancelOnly: true,
    previousSlaVersion,
  });

  let surveyToken: string | null = null;
  try {
    const issued = await issueSatisfactionSurveyForTicket({
      ticketId: updated.id,
      organisationId,
      recipientId: updated.createdById,
    });
    surveyToken = issued.token;
  } catch (err: any) {
    console.warn("[Survey] Failed to issue satisfaction survey:", err?.message || err);
  }

  return {
    ...updated,
    ...(surveyToken ? { surveyToken } : {}),
  };
}

/**
 * Reopens a CLOSED ticket within the configured reopening window.
 */
export async function reopenTicket(
  ticketId: string,
  organisationId: string,
  actor: AuthenticatedUser,
  reason?: string
) {
  assertRole(actor, [UserRole.RESIDENT, ...STAFF_AND_ADMINS], "reopen tickets");
  const { updated, previousSlaVersion } = await prisma.$transaction(async (tx) => {
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, organisationId },
    });

    if (!ticket) {
      throw createServiceError("Ticket not found", 404);
    }

    await assertStoreAccess(ticket, actor, organisationId);

    if (actor.role === UserRole.RESIDENT && ticket.createdById !== actor.id) {
      throw createServiceError("Ticket not found", 404);
    }

    if (ticket.mergedIntoId) {
      throw createServiceError(
        "Merged duplicate tickets cannot be reopened.",
        400
      );
    }

    if (ticket.status !== TicketStatus.CLOSED) {
      throw createServiceError(
        `Cannot reopen ticket in status ${ticket.status}. Must be CLOSED.`,
        400
      );
    }

    if (!isReopenWindowActive(ticket.reopenUntil)) {
      throw createServiceError(
        "Reopening window has expired. Ticket cannot be reopened.",
        400
      );
    }

    const now = new Date();
    const newSlaDeadline = await calculateSlaDeadlineForProperty(now, ticket.priority, ticket.propertyId, organisationId);

    const changed = await tx.ticket.updateMany({
      where: {
        id: ticketId,
        organisationId,
        status: TicketStatus.CLOSED,
        assignedToId: ticket.assignedToId,
        slaVersion: ticket.slaVersion,
      },
      data: {
        status: TicketStatus.TRIAGED,
        assignedToId: null,
        resolvedAt: null,
        closedAt: null,
        slaStartedAt: now,
        slaDeadline: newSlaDeadline,
        slaPausedAt: null,
        slaWarningSentAt: null,
        slaEscalatedAt: null,
        slaVersion: ticket.slaVersion + 1,
      },
    });

    if (changed.count === 0) {
      throw createServiceError("Ticket changed while reopening. Refresh and try again.", 409);
    }

    const updatedTicket = await tx.ticket.findUniqueOrThrow({
      where: { id_organisationId: { id: ticketId, organisationId } },
      include: { property: true, unit: true, creator: true, assignedTo: true },
    });

    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId,
        actorId: actor.id,
        eventType: "TICKET_REOPENED",
        previousStatus: ticket.status,
        newStatus: TicketStatus.TRIAGED,
        description: reason
          ? `Ticket reopened: ${reason}`
          : `Ticket reopened by ${actor.name}`,
        metadata: {
          slaDeadline: newSlaDeadline.toISOString(),
          slaVersion: updatedTicket.slaVersion,
        },
      },
    });

    return {
      updated: updatedTicket,
      previousSlaVersion: ticket.slaVersion,
    };
  });

  await syncTicketSlaJobs(updated, { previousSlaVersion });

  return updated;
}

/**
 * Handles generic ticket status transitions.
 */
export async function updateTicketStatus({
  ticketId,
  organisationId,
  actor,
  newStatus,
}: {
  ticketId: string;
  organisationId: string;
  actor: AuthenticatedUser;
  newStatus: TicketStatus;
}) {
  if (newStatus === TicketStatus.RESOLVED) {
    return resolveTicket(ticketId, organisationId, actor);
  }

  if (newStatus === TicketStatus.CLOSED) {
    return closeTicket(ticketId, organisationId, actor);
  }

  if (newStatus === TicketStatus.REOPENED) {
    throw createServiceError("Use the reopen action to reopen a ticket", 400);
  }
  const { updated, previousSlaVersion, slaAction } = await prisma.$transaction(async (tx) => {
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, organisationId },
    });

    if (!ticket) {
      throw createServiceError("Ticket not found", 404);
    }

    await assertStoreAccess(ticket, actor, organisationId);
    if (newStatus === TicketStatus.IN_PROGRESS || newStatus === TicketStatus.ON_HOLD) {
      assertCanWorkTicket(ticket, actor);
    } else {
      assertRole(actor, STAFF_AND_ADMINS, "change ticket status");
    }

    if (!isValidTransition(ticket.status, newStatus)) {
      throw createServiceError(
        `Invalid ticket status transition from ${ticket.status} to ${newStatus}.`,
        400
      );
    }

    const now = new Date();
    const updateData: any = { status: newStatus };
    let nextSlaAction: "none" | "cancel" | "schedule" = "none";

    if (newStatus === TicketStatus.ON_HOLD) {
      updateData.slaPausedAt = now;
      updateData.slaVersion = ticket.slaVersion + 1;
      nextSlaAction = "cancel";
    } else if (
      ticket.status === TicketStatus.ON_HOLD &&
      newStatus === TicketStatus.IN_PROGRESS
    ) {
      const baseStart = ticket.slaStartedAt ?? ticket.createdAt;
      const baseDeadline =
        ticket.slaDeadline ?? calculateSlaDeadline(baseStart, ticket.priority);
      const calendar = await getOptionalPropertyBusinessHoursConfig(ticket.propertyId, organisationId);
      if (calendar && ticket.slaPausedAt && ticket.slaStartedAt && ticket.slaDeadline &&
          isBusinessSlaWindow(ticket.slaStartedAt, ticket.slaDeadline, ticket.priority, calendar)) {
        Object.assign(updateData, calculateBusinessSlaResumeWindow(
          ticket.slaPausedAt,
          now,
          baseDeadline,
          ticket.priority,
          calendar,
        ));
      } else {
        const pausedMs = ticket.slaPausedAt
          ? Math.max(0, now.getTime() - ticket.slaPausedAt.getTime())
          : 0;
        updateData.slaStartedAt = new Date(baseStart.getTime() + pausedMs);
        updateData.slaDeadline = new Date(baseDeadline.getTime() + pausedMs);
      }
      updateData.slaPausedAt = null;
      updateData.slaVersion = ticket.slaVersion + 1;
      nextSlaAction = "schedule";
    }

    const changed = await tx.ticket.updateMany({
      where: {
        id: ticketId,
        organisationId,
        status: ticket.status,
        assignedToId: ticket.assignedToId,
        slaVersion: ticket.slaVersion,
      },
      data: updateData,
    });

    if (changed.count === 0) {
      throw createServiceError("Ticket changed while updating status. Refresh and try again.", 409);
    }

    const updatedTicket = await tx.ticket.findUniqueOrThrow({
      where: { id_organisationId: { id: ticketId, organisationId } },
      include: { property: true, unit: true, creator: true, assignedTo: true },
    });

    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId,
        actorId: actor.id,
        eventType: "STATUS_CHANGED",
        previousStatus: ticket.status,
        newStatus,
        description: `Ticket status transitioned from ${ticket.status} to ${newStatus}`,
      },
    });

    return {
      updated: updatedTicket,
      previousSlaVersion: ticket.slaVersion,
      slaAction: nextSlaAction,
    };
  });

  if (slaAction === "cancel") {
    await syncTicketSlaJobs(updated, {
      cancelOnly: true,
      previousSlaVersion,
    });
  } else if (slaAction === "schedule") {
    await syncTicketSlaJobs(updated, { previousSlaVersion });
  }

  return updated;
}

/**
 * Retrieves chronological event history for a ticket.
 */
export async function getTicketEvents(
  ticketId: string,
  organisationId: string,
  actor?: AuthenticatedUser
) {
  const ticket = await prisma.ticket.findUnique({
    where: { id_organisationId: { id: ticketId, organisationId } },
    select: {
      id: true,
      propertyId: true,
      createdById: true,
      assignedToId: true,
    },
  });

  if (!ticket) {
    throw createServiceError("Ticket not found", 404);
  }

  if (actor) {
    await assertStoreAccess(ticket, actor, organisationId);

    if (actor.role === UserRole.RESIDENT && ticket.createdById !== actor.id) {
      throw createServiceError("Ticket not found", 404);
    }

    if (actor.role === UserRole.TECHNICIAN && ticket.assignedToId !== actor.id) {
      throw createServiceError("Ticket not found", 404);
    }
  }

  const rows = await prisma.$queryRaw<Array<Record<string, any>>>(Prisma.sql`
    SELECT
      e."id",
      e."organisationId",
      e."ticketId",
      e."actorId",
      e."eventType",
      e."previousStatus"::text AS "previousStatus",
      e."newStatus"::text AS "newStatus",
      e."description",
      e."metadata",
      e."createdAt",
      CASE
        WHEN ea."id" IS NULL THEN NULL
        ELSE json_build_object(
          'id', ea."id",
          'name', ea."name",
          'email', ea."email",
          'role', ea."role"::text
        )
      END AS "actor"
    FROM "TicketEvent" e
    LEFT JOIN "User" ea
      ON ea."id" = e."actorId" AND ea."organisationId" = e."organisationId"
    WHERE e."ticketId" = ${ticketId} AND e."organisationId" = ${organisationId}
    ORDER BY e."createdAt" ASC
  `);

  return rows;
}

/**
 * Merges a duplicate ticket into the original ticket.
 * Transfers comments and watchers, then closes the duplicate.
 */
export async function mergeTickets(
  originalTicketId: string,
  duplicateTicketId: string,
  organisationId: string,
  actor: AuthenticatedUser
) {
  if (
    actor.role !== UserRole.ORG_ADMIN &&
    actor.role !== UserRole.STAFF
  ) {
    throw createServiceError(
      "Forbidden: You do not have permission to merge tickets",
      403
    );
  }

  const duplicateIdInput = duplicateTicketId.trim();

  if (duplicateIdInput.length < 8) {
    throw createServiceError(
      "Enter at least 8 characters of the duplicate ticket ID",
      400
    );
  }

  const { mergedDuplicate, previousSlaVersion } = await prisma.$transaction(async (tx) => {
    const originalTicket = await tx.ticket.findFirst({
      where: {
        id: originalTicketId,
        organisationId,
      },
    });

    // Resolve short ID or full UUID.
    const duplicateMatches = await tx.ticket.findMany({
      where: {
        organisationId,
        id: {
          startsWith: duplicateIdInput,
        },
      },
      select: {
        id: true,
      },
      take: 2,
    });

    if (duplicateMatches.length === 0) {
      throw createServiceError("Duplicate ticket not found", 404);
    }

    if (duplicateMatches.length > 1) {
      throw createServiceError(
        "Ambiguous ticket ID. Please enter more characters.",
        409
      );
    }

    const resolvedDuplicateTicketId = duplicateMatches[0].id;

    if (originalTicketId === resolvedDuplicateTicketId) {
      throw createServiceError(
        "A ticket cannot be merged into itself",
        400
      );
    }

    const duplicateTicket = await tx.ticket.findFirst({
      where: {
        id: resolvedDuplicateTicketId,
        organisationId,
      },
    });

    if (!originalTicket || !duplicateTicket) {
      throw createServiceError("Ticket not found", 404);
    }

    await assertStoreAccess(originalTicket, actor, organisationId);
    await assertStoreAccess(duplicateTicket, actor, organisationId);

    if (duplicateTicket.mergedIntoId) {
      throw createServiceError(
        "This ticket has already been merged",
        409
      );
    }

    if (originalTicket.mergedIntoId) {
      throw createServiceError(
        "Cannot merge into another duplicate ticket",
        400
      );
    }

    const now = new Date();

    // Transfer comments to the original ticket.
    await tx.comment.updateMany({
      where: {
        ticketId: resolvedDuplicateTicketId,
        organisationId,
      },
      data: {
        ticketId: originalTicketId,
      },
    });

    // Get duplicate ticket watchers.
    const duplicateWatchers = await tx.ticketWatcher.findMany({
      where: {
        ticketId: resolvedDuplicateTicketId,
        organisationId,
      },
    });

    // Transfer watchers without creating duplicates.
    if (duplicateWatchers.length > 0) {
      await tx.ticketWatcher.createMany({
        data: duplicateWatchers.map((watcher) => ({
          ticketId: originalTicketId,
          userId: watcher.userId,
          organisationId,
        })),
        skipDuplicates: true,
      });
    }

    // Remove watchers from duplicate ticket.
    await tx.ticketWatcher.deleteMany({
      where: {
        ticketId: resolvedDuplicateTicketId,
        organisationId,
      },
    });

    // Close and link duplicate ticket with optimistic concurrency protection.
    const mergeUpdate = await tx.ticket.updateMany({
      where: {
        id: resolvedDuplicateTicketId,
        organisationId,
        mergedIntoId: null,
        slaVersion: duplicateTicket.slaVersion,
      },
      data: {
        status: TicketStatus.CLOSED,
        closedAt: now,
        reopenUntil: null,
        mergedIntoId: originalTicketId,
        slaPausedAt: null,
        slaVersion: duplicateTicket.slaVersion + 1,
      },
    });

    if (mergeUpdate.count === 0) {
      throw createServiceError(
        "Ticket changed while merging. Refresh and try again.",
        409
      );
    }

    const mergedDuplicate = await tx.ticket.findUniqueOrThrow({
      where: {
        id_organisationId: {
          id: resolvedDuplicateTicketId,
          organisationId,
        },
      },
    });

    // Record merge event on original ticket.
    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId: originalTicketId,
        actorId: actor.id,
        eventType: "TICKET_MERGED",
        description: `Duplicate ticket ${resolvedDuplicateTicketId} merged into this ticket by ${actor.name}`,
        metadata: {
          duplicateTicketId: resolvedDuplicateTicketId,
        },
      },
    });

    // Record merge event on duplicate ticket.
    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId: resolvedDuplicateTicketId,
        actorId: actor.id,
        eventType: "TICKET_MERGED_INTO",
        previousStatus: duplicateTicket.status,
        newStatus: TicketStatus.CLOSED,
        description: `Ticket merged into ${originalTicketId} by ${actor.name}`,
        metadata: {
          originalTicketId,
        },
      },
    });

    return {
      mergedDuplicate,
      previousSlaVersion: duplicateTicket.slaVersion,
    };
  });

  await syncTicketSlaJobs(mergedDuplicate, {
    cancelOnly: true,
    previousSlaVersion,
  });

  return mergedDuplicate;
}

/**
 * Updates a ticket's SLA deadline, increments slaVersion, and reschedules delayed BullMQ SLA jobs.
 */
export async function updateTicketSlaDeadline(
  ticketId: string,
  organisationId: string,
  actor: AuthenticatedUser,
  slaDeadlineInput: string | Date
) {
  assertRole(actor, ALL_TICKET_MANAGERS, "update ticket SLA");

  const nextDeadline =
    slaDeadlineInput instanceof Date
      ? slaDeadlineInput
      : new Date(slaDeadlineInput);

  if (Number.isNaN(nextDeadline.getTime())) {
    throw createServiceError("Invalid SLA deadline", 400);
  }

  const { updated, previousSlaVersion } = await prisma.$transaction(async (tx) => {
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, organisationId },
    });

    if (!ticket) {
      throw createServiceError("Ticket not found", 404);
    }

    await assertStoreAccess(ticket, actor, organisationId);

    if (
      ticket.mergedIntoId ||
      ticket.status === TicketStatus.RESOLVED ||
      ticket.status === TicketStatus.CLOSED
    ) {
      throw createServiceError(
        `Cannot update SLA deadline for ticket in status ${ticket.status}`,
        400
      );
    }

    const slaStartedAt = ticket.slaStartedAt ?? ticket.createdAt;
    if (nextDeadline.getTime() <= slaStartedAt.getTime()) {
      throw createServiceError(
        "SLA deadline must be after the SLA start time",
        400
      );
    }

    const changed = await tx.ticket.updateMany({
      where: {
        id: ticketId,
        organisationId,
        status: ticket.status,
        slaVersion: ticket.slaVersion,
      },
      data: {
        slaStartedAt,
        slaDeadline: nextDeadline,
        slaWarningSentAt: null,
        slaEscalatedAt: null,
        slaVersion: ticket.slaVersion + 1,
      },
    });

    if (changed.count === 0) {
      throw createServiceError(
        "Ticket changed while updating SLA deadline. Refresh and try again.",
        409
      );
    }

    const updatedTicket = await tx.ticket.findUniqueOrThrow({
      where: { id_organisationId: { id: ticketId, organisationId } },
      include: { property: true, unit: true, creator: true, assignedTo: true },
    });

    await tx.ticketEvent.create({
      data: {
        organisationId,
        ticketId,
        actorId: actor.id,
        eventType: "SLA_DEADLINE_UPDATED",
        description: `SLA deadline updated by ${actor.name}`,
        metadata: {
          previousDeadline: ticket.slaDeadline?.toISOString() ?? null,
          newDeadline: nextDeadline.toISOString(),
          slaVersion: updatedTicket.slaVersion,
        },
      },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId: actor.id,
        action: "SLA_DEADLINE_UPDATED",
        entityType: "Ticket",
        entityId: ticketId,
        oldValues: {
          slaDeadline: ticket.slaDeadline?.toISOString() ?? null,
          slaVersion: ticket.slaVersion,
        },
        newValues: {
          slaDeadline: nextDeadline.toISOString(),
          slaVersion: updatedTicket.slaVersion,
        },
      },
    });

    return {
      updated: updatedTicket,
      previousSlaVersion: ticket.slaVersion,
    };
  });

  if (updated.status === TicketStatus.ON_HOLD || updated.slaPausedAt) {
    await syncTicketSlaJobs(updated, {
      cancelOnly: true,
      previousSlaVersion,
    });
  } else {
    await syncTicketSlaJobs(updated, { previousSlaVersion });
  }

  return updated;
}
