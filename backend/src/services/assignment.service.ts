import prisma from "../lib/prisma";
import {
  AssignmentStrategy,
  TicketStatus,
  UserRole,
} from "../generated/prisma/enums";
import type { AuthenticatedUser } from "../types/express";
import { createServiceError } from "./ticket.service";

export const INACTIVE_WORKLOAD_STATUSES: readonly TicketStatus[] = [
  TicketStatus.RESOLVED,
  TicketStatus.CLOSED,
];

export type AutoAssignmentStrategy = "ROUND_ROBIN" | "LEAST_LOADED";

export interface TeamTechnicianCandidate {
  technicianId: string;
  memberCreatedAt: Date;
  name: string;
  email: string;
}

export interface TeamSelectionResult {
  team: {
    id: string;
    name: string;
  };
  selected: TeamTechnicianCandidate;
  strategy: AutoAssignmentStrategy;
  activeTicketCount?: number;
}

/**
 * Pure deterministic round-robin selector.
 * Candidates must already be filtered to eligible active/available technicians
 * and sorted by (memberCreatedAt ASC, technicianId ASC).
 * If the previously assigned technician is no longer eligible, continues from
 * the next eligible technician after lastMemberOrder without resetting unnecessarily.
 */
export function selectRoundRobinCandidate(
  candidates: readonly TeamTechnicianCandidate[],
  lastAssignedTechnicianId: string | null,
  lastMemberOrder?: { createdAt: Date; technicianId: string } | null
): TeamTechnicianCandidate | null {
  if (candidates.length === 0) {
    return null;
  }

  if (!lastAssignedTechnicianId) {
    return candidates[0];
  }

  const currentIdx = candidates.findIndex(
    (c) => c.technicianId === lastAssignedTechnicianId
  );

  if (currentIdx >= 0) {
    return candidates[(currentIdx + 1) % candidates.length];
  }

  if (lastMemberOrder) {
    const lastTs = lastMemberOrder.createdAt.getTime();
    const nextAfterRemoved = candidates.find((c) => {
      const candidateTs = c.memberCreatedAt.getTime();
      return (
        candidateTs > lastTs ||
        (candidateTs === lastTs && c.technicianId > lastMemberOrder.technicianId)
      );
    });
    if (nextAfterRemoved) {
      return nextAfterRemoved;
    }
  }

  return candidates[0];
}

/**
 * Pure deterministic least-loaded selector.
 * Tie-breaking order:
 *  1. Lowest active ticket count (excluding RESOLVED and CLOSED)
 *  2. Earliest team membership timestamp (memberCreatedAt ASC)
 *  3. Lexicographical technicianId ASC (UUID ascending)
 */
export function selectLeastLoadedCandidate(
  candidates: readonly TeamTechnicianCandidate[],
  workloadByTechnicianId: ReadonlyMap<string, number>
): { candidate: TeamTechnicianCandidate; activeTicketCount: number } | null {
  if (candidates.length === 0) {
    return null;
  }

  const sorted = [...candidates].sort((a, b) => {
    const loadA = workloadByTechnicianId.get(a.technicianId) ?? 0;
    const loadB = workloadByTechnicianId.get(b.technicianId) ?? 0;
    if (loadA !== loadB) {
      return loadA - loadB;
    }

    const createdDiff = a.memberCreatedAt.getTime() - b.memberCreatedAt.getTime();
    if (createdDiff !== 0) {
      return createdDiff;
    }

    return a.technicianId.localeCompare(b.technicianId);
  });

  const chosen = sorted[0];
  return {
    candidate: chosen,
    activeTicketCount: workloadByTechnicianId.get(chosen.technicianId) ?? 0,
  };
}

/**
 * Acquires a PostgreSQL row-level lock (SELECT ... FOR UPDATE) on the team row
 * inside the caller's transaction, then selects the next eligible technician
 * using ROUND_ROBIN or LEAST_LOADED.
 */
export async function lockAndSelectTeamTechnician(
  tx: any,
  organisationId: string,
  teamId: string,
  strategy: AutoAssignmentStrategy,
  options: { excludeTechnicianId?: string } = {}
): Promise<TeamSelectionResult> {
  let teamRow: {
    id: string;
    name: string;
    isActive: boolean;
    lastAssignedTechnicianId: string | null;
  } | null = null;

  if (typeof tx.$queryRaw === "function") {
    const lockedTeams = (await tx.$queryRaw`
      SELECT id, name, "isActive", "lastAssignedTechnicianId"
      FROM "Team"
      WHERE id = ${teamId} AND "organisationId" = ${organisationId}
      FOR UPDATE
    `) as Array<{
      id: string;
      name: string;
      isActive: boolean;
      lastAssignedTechnicianId: string | null;
    }>;
    teamRow = lockedTeams[0] ?? null;
  } else {
    teamRow = await tx.team.findFirst({
      where: { id: teamId, organisationId },
      select: {
        id: true,
        name: true,
        isActive: true,
        lastAssignedTechnicianId: true,
      },
    });
  }

  if (!teamRow) {
    throw createServiceError("Team not found in this organisation", 404);
  }

  if (!teamRow.isActive) {
    throw createServiceError("Selected team is inactive", 400);
  }

  const members = await tx.teamMember.findMany({
    where: {
      organisationId,
      teamId,
      isActive: true,
      technician: {
        organisationId,
        role: UserRole.TECHNICIAN,
        isActive: true,
        isAvailable: true,
      },
    },
    include: {
      technician: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
    orderBy: [{ createdAt: "asc" }, { technicianId: "asc" }],
  });

  let candidates: TeamTechnicianCandidate[] = members.map((m: any) => ({
    technicianId: m.technician.id,
    memberCreatedAt: m.createdAt,
    name: m.technician.name,
    email: m.technician.email,
  }));

  if (options.excludeTechnicianId) {
    candidates = candidates.filter(
      (c) => c.technicianId !== options.excludeTechnicianId
    );
  }

  if (candidates.length === 0) {
    throw createServiceError(
      "No eligible active and available technicians found in the selected team",
      409
    );
  }

  if (strategy === "ROUND_ROBIN") {
    let lastMemberOrder: { createdAt: Date; technicianId: string } | null = null;
    if (
      teamRow.lastAssignedTechnicianId &&
      !candidates.some((c) => c.technicianId === teamRow!.lastAssignedTechnicianId)
    ) {
      lastMemberOrder = await tx.teamMember.findFirst({
        where: {
          organisationId,
          teamId,
          technicianId: teamRow.lastAssignedTechnicianId,
        },
        select: {
          createdAt: true,
          technicianId: true,
        },
      });
    }

    const selected = selectRoundRobinCandidate(
      candidates,
      teamRow.lastAssignedTechnicianId,
      lastMemberOrder
    );

    if (!selected) {
      throw createServiceError(
        "No eligible active and available technicians found in the selected team",
        409
      );
    }

    await tx.team.updateMany({
      where: {
        id: teamId,
        organisationId,
      },
      data: {
        lastAssignedTechnicianId: selected.technicianId,
      },
    });

    return {
      team: { id: teamRow.id, name: teamRow.name },
      selected,
      strategy,
    };
  }

  const candidateIds = candidates.map((c) => c.technicianId);
  const grouped = await tx.ticket.groupBy({
    by: ["assignedToId"],
    where: {
      organisationId,
      assignedToId: { in: candidateIds },
      status: { notIn: [...INACTIVE_WORKLOAD_STATUSES] },
      mergedIntoId: null,
    },
    _count: {
      _all: true,
    },
  });

  const workloadMap = new Map<string, number>();
  for (const row of grouped) {
    if (row.assignedToId) {
      workloadMap.set(row.assignedToId, row._count._all);
    }
  }

  const leastLoaded = selectLeastLoadedCandidate(candidates, workloadMap);
  if (!leastLoaded) {
    throw createServiceError(
      "No eligible active and available technicians found in the selected team",
      409
    );
  }

  return {
    team: { id: teamRow.id, name: teamRow.name },
    selected: leastLoaded.candidate,
    strategy,
    activeTicketCount: leastLoaded.activeTicketCount,
  };
}

function assertOrgAdmin(actor: AuthenticatedUser, action: string): void {
  if (actor.role !== UserRole.ORG_ADMIN) {
    throw createServiceError(
      `Forbidden: Only organisation admins can ${action}`,
      403
    );
  }
}

function assertStaffOrAdmin(actor: AuthenticatedUser, action: string): void {
  if (actor.role !== UserRole.ORG_ADMIN && actor.role !== UserRole.STAFF) {
    throw createServiceError(
      `Forbidden: You do not have permission to ${action}`,
      403
    );
  }
}

export async function createTeam(
  organisationId: string,
  actor: AuthenticatedUser,
  input: {
    name: string;
    description?: string;
    defaultStrategy?: AssignmentStrategy;
  }
) {
  assertOrgAdmin(actor, "create teams");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.team.findFirst({
      where: {
        organisationId,
        name: { equals: input.name.trim(), mode: "insensitive" },
      },
    });
    if (existing) {
      throw createServiceError(
        "A team with this name already exists in the organisation",
        409
      );
    }

    const team = await tx.team.create({
      data: {
        organisationId,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        defaultStrategy: input.defaultStrategy ?? AssignmentStrategy.ROUND_ROBIN,
      },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId: actor.id,
        action: "TEAM_CREATED",
        entityType: "Team",
        entityId: team.id,
        newValues: {
          name: team.name,
          defaultStrategy: team.defaultStrategy,
        },
      },
    });

    return team;
  });
}

export async function listTeams(
  organisationId: string,
  actor: AuthenticatedUser
) {
  assertStaffOrAdmin(actor, "list teams");

  const teams = await prisma.team.findMany({
    where: { organisationId },
    include: {
      members: {
        include: {
          technician: {
            select: {
              id: true,
              name: true,
              email: true,
              isActive: true,
              isAvailable: true,
            },
          },
        },
        orderBy: [{ createdAt: "asc" }, { technicianId: "asc" }],
      },
    },
    orderBy: { name: "asc" },
  });

  const activeTicketCounts = await prisma.ticket.groupBy({
    by: ["assignedToId"],
    where: {
      organisationId,
      assignedToId: { not: null },
      status: { notIn: [...INACTIVE_WORKLOAD_STATUSES] },
      mergedIntoId: null,
    },
    _count: { _all: true },
  });

  const workloadByTech = new Map<string, number>();
  for (const row of activeTicketCounts) {
    if (row.assignedToId) {
      workloadByTech.set(row.assignedToId, row._count._all);
    }
  }

  return teams.map((team) => ({
    ...team,
    members: team.members.map((member) => ({
      ...member,
      activeTicketCount: workloadByTech.get(member.technicianId) ?? 0,
    })),
  }));
}

export async function getTeamById(
  teamId: string,
  organisationId: string,
  actor: AuthenticatedUser
) {
  assertStaffOrAdmin(actor, "view teams");

  const team = await prisma.team.findUnique({
    where: {
      id_organisationId: {
        id: teamId,
        organisationId,
      },
    },
    include: {
      members: {
        include: {
          technician: {
            select: {
              id: true,
              name: true,
              email: true,
              isActive: true,
              isAvailable: true,
            },
          },
        },
        orderBy: [{ createdAt: "asc" }, { technicianId: "asc" }],
      },
    },
  });

  if (!team) {
    throw createServiceError("Team not found", 404);
  }

  const techIds = team.members.map((m) => m.technicianId);
  const activeTicketCounts =
    techIds.length > 0
      ? await prisma.ticket.groupBy({
          by: ["assignedToId"],
          where: {
            organisationId,
            assignedToId: { in: techIds },
            status: { notIn: [...INACTIVE_WORKLOAD_STATUSES] },
            mergedIntoId: null,
          },
          _count: { _all: true },
        })
      : [];

  const workloadByTech = new Map<string, number>();
  for (const row of activeTicketCounts) {
    if (row.assignedToId) {
      workloadByTech.set(row.assignedToId, row._count._all);
    }
  }

  return {
    ...team,
    members: team.members.map((member) => ({
      ...member,
      activeTicketCount: workloadByTech.get(member.technicianId) ?? 0,
    })),
  };
}

export async function addTeamMember(
  teamId: string,
  organisationId: string,
  technicianId: string,
  actor: AuthenticatedUser
) {
  assertOrgAdmin(actor, "manage team members");

  return prisma.$transaction(async (tx) => {
    const team = await tx.team.findUnique({
      where: {
        id_organisationId: { id: teamId, organisationId },
      },
    });
    if (!team) {
      throw createServiceError("Team not found", 404);
    }

    const technician = await tx.user.findUnique({
      where: {
        id_organisationId: { id: technicianId, organisationId },
      },
    });
    if (!technician || technician.role !== UserRole.TECHNICIAN) {
      throw createServiceError(
        "Technician not found in this organisation",
        404
      );
    }

    const member = await tx.teamMember.upsert({
      where: {
        teamId_technicianId: {
          teamId,
          technicianId,
        },
      },
      create: {
        organisationId,
        teamId,
        technicianId,
        isActive: true,
      },
      update: {
        isActive: true,
      },
      include: {
        technician: {
          select: {
            id: true,
            name: true,
            email: true,
            isActive: true,
            isAvailable: true,
          },
        },
      },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId: actor.id,
        action: "TEAM_MEMBER_ADDED",
        entityType: "TeamMember",
        entityId: member.id,
        newValues: {
          teamId,
          technicianId,
          isActive: true,
        },
      },
    });

    return member;
  });
}

export async function updateTeamMemberStatus(
  teamId: string,
  technicianId: string,
  organisationId: string,
  isActive: boolean,
  actor: AuthenticatedUser
) {
  assertOrgAdmin(actor, "update team membership");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.teamMember.findFirst({
      where: {
        teamId,
        technicianId,
        organisationId,
      },
    });

    if (!existing) {
      throw createServiceError("Team member not found", 404);
    }

    const updated = await tx.teamMember.update({
      where: {
        id_organisationId: {
          id: existing.id,
          organisationId,
        },
      },
      data: { isActive },
      include: {
        technician: {
          select: {
            id: true,
            name: true,
            email: true,
            isActive: true,
            isAvailable: true,
          },
        },
      },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId: actor.id,
        action: "TEAM_MEMBER_STATUS_UPDATED",
        entityType: "TeamMember",
        entityId: existing.id,
        oldValues: { isActive: existing.isActive },
        newValues: { isActive },
      },
    });

    return updated;
  });
}

export async function updateTechnicianAvailability(
  technicianId: string,
  organisationId: string,
  input: { isActive?: boolean; isAvailable?: boolean },
  actor: AuthenticatedUser
) {
  assertOrgAdmin(actor, "update technician availability");

  return prisma.$transaction(async (tx) => {
    const technician = await tx.user.findUnique({
      where: {
        id_organisationId: {
          id: technicianId,
          organisationId,
        },
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        isAvailable: true,
      },
    });

    if (!technician || technician.role !== UserRole.TECHNICIAN) {
      throw createServiceError(
        "Technician not found in this organisation",
        404
      );
    }

    const nextIsActive = input.isActive ?? technician.isActive;
    const nextIsAvailable = input.isAvailable ?? technician.isAvailable;

    const updated = await tx.user.update({
      where: {
        id_organisationId: {
          id: technicianId,
          organisationId,
        },
      },
      data: {
        isActive: nextIsActive,
        isAvailable: nextIsAvailable,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        isAvailable: true,
      },
    });

    await tx.auditLog.create({
      data: {
        organisationId,
        actorId: actor.id,
        action: "TECHNICIAN_AVAILABILITY_UPDATED",
        entityType: "User",
        entityId: technicianId,
        oldValues: {
          isActive: technician.isActive,
          isAvailable: technician.isAvailable,
        },
        newValues: {
          isActive: nextIsActive,
          isAvailable: nextIsAvailable,
        },
      },
    });

    return updated;
  });
}
