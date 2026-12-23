import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  AssignmentStrategy,
  TicketPriority,
  TicketStatus,
  UserRole,
} from "../src/generated/prisma/enums";
import type { AuthenticatedUser } from "../src/types/express";

const {
  teamFindUniqueMock,
  teamFindFirstMock,
  teamUpdateManyMock,
  teamMemberFindManyMock,
  teamMemberFindFirstMock,
  ticketFindFirstMock,
  ticketFindUniqueOrThrowMock,
  ticketCreateMock,
  ticketUpdateManyMock,
  ticketGroupByMock,
  ticketEventCreateMock,
  auditLogCreateMock,
  propertyFindFirstMock,
  unitFindFirstMock,
  userFindUniqueMock,
  queryRawMock,
  txMock,
} = vi.hoisted(() => {
  const teamFindUniqueMock = vi.fn();
  const teamFindFirstMock = vi.fn();
  const teamUpdateManyMock = vi.fn();
  const teamMemberFindManyMock = vi.fn();
  const teamMemberFindFirstMock = vi.fn();
  const ticketFindFirstMock = vi.fn();
  const ticketFindUniqueOrThrowMock = vi.fn();
  const ticketCreateMock = vi.fn();
  const ticketUpdateManyMock = vi.fn();
  const ticketGroupByMock = vi.fn();
  const ticketEventCreateMock = vi.fn();
  const auditLogCreateMock = vi.fn();
  const propertyFindFirstMock = vi.fn();
  const unitFindFirstMock = vi.fn();
  const userFindUniqueMock = vi.fn();
  const queryRawMock = vi.fn();

  const txMock = {
    $queryRaw: queryRawMock,
    team: {
      findUnique: teamFindUniqueMock,
      findFirst: teamFindFirstMock,
      updateMany: teamUpdateManyMock,
    },
    teamMember: {
      findMany: teamMemberFindManyMock,
      findFirst: teamMemberFindFirstMock,
    },
    ticket: {
      findFirst: ticketFindFirstMock,
      findUniqueOrThrow: ticketFindUniqueOrThrowMock,
      create: ticketCreateMock,
      updateMany: ticketUpdateManyMock,
      groupBy: ticketGroupByMock,
    },
    ticketEvent: {
      create: ticketEventCreateMock,
    },
    auditLog: {
      create: auditLogCreateMock,
    },
    property: {
      findFirst: propertyFindFirstMock,
    },
    unit: {
      findFirst: unitFindFirstMock,
    },
    user: {
      findUnique: userFindUniqueMock,
    },
  };

  return {
    teamFindUniqueMock,
    teamFindFirstMock,
    teamUpdateManyMock,
    teamMemberFindManyMock,
    teamMemberFindFirstMock,
    ticketFindFirstMock,
    ticketFindUniqueOrThrowMock,
    ticketCreateMock,
    ticketUpdateManyMock,
    ticketGroupByMock,
    ticketEventCreateMock,
    auditLogCreateMock,
    propertyFindFirstMock,
    unitFindFirstMock,
    userFindUniqueMock,
    queryRawMock,
    txMock,
  };
});

vi.mock("../src/lib/prisma", () => ({
  default: {
    ...txMock,
    $transaction: vi.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
  },
}));

vi.mock("../src/services/sla.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/services/sla.service")>();
  return {
    ...actual,
    syncTicketSlaJobs: vi.fn().mockResolvedValue({
      warningScheduled: false,
      escalationScheduled: false,
      skippedReason: "test_mocked",
    }),
  };
});

import {
  INACTIVE_WORKLOAD_STATUSES,
  lockAndSelectTeamTechnician,
  selectLeastLoadedCandidate,
  selectRoundRobinCandidate,
  TeamTechnicianCandidate,
} from "../src/services/assignment.service";
import { assignTicket, createTicket } from "../src/services/ticket.service";
import { assignTicketSchema, createTicketSchema } from "../src/schemas/ticket.schema";

const orgAId = "11111111-1111-4111-8111-111111111111";
const orgBId = "22222222-2222-4222-8222-222222222222";
const teamAId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const teamBId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const propId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const unitId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ticketId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const tech1Id = "00000000-0000-4000-8000-000000000001";
const tech2Id = "00000000-0000-4000-8000-000000000002";
const tech3Id = "00000000-0000-4000-8000-000000000003";

const adminActor: AuthenticatedUser = {
  id: "99999999-9999-9999-9999-999999999991",
  email: "admin@acme.com",
  name: "Alice Admin",
  role: UserRole.ORG_ADMIN,
  organisationId: orgAId,
};

const residentActor: AuthenticatedUser = {
  id: "99999999-9999-9999-9999-999999999992",
  email: "resident@acme.com",
  name: "Bob Resident",
  role: UserRole.RESIDENT,
  organisationId: orgAId,
  unitId,
};

const techActor: AuthenticatedUser = {
  id: tech1Id,
  email: "tech1@acme.com",
  name: "Tech One",
  role: UserRole.TECHNICIAN,
  organisationId: orgAId,
};

const candidates: TeamTechnicianCandidate[] = [
  {
    technicianId: tech1Id,
    memberCreatedAt: new Date("2026-12-01T10:00:00.000Z"),
    name: "Tech One",
    email: "tech1@acme.com",
  },
  {
    technicianId: tech2Id,
    memberCreatedAt: new Date("2026-12-01T11:00:00.000Z"),
    name: "Tech Two",
    email: "tech2@acme.com",
  },
  {
    technicianId: tech3Id,
    memberCreatedAt: new Date("2026-12-01T12:00:00.000Z"),
    name: "Tech Three",
    email: "tech3@acme.com",
  },
];

describe("Team Round-Robin and Least-Loaded Assignment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    teamUpdateManyMock.mockResolvedValue({ count: 1 });
    ticketUpdateManyMock.mockResolvedValue({ count: 1 });
    ticketEventCreateMock.mockResolvedValue({ id: "event-1" });
    auditLogCreateMock.mockResolvedValue({ id: "audit-1" });
  });

  describe("1. Round-robin pure selection & continuity", () => {
    it("rotates fairly across eligible technicians without resetting", () => {
      const first = selectRoundRobinCandidate(candidates, null);
      expect(first?.technicianId).toBe(tech1Id);

      const second = selectRoundRobinCandidate(candidates, first!.technicianId);
      expect(second?.technicianId).toBe(tech2Id);

      const third = selectRoundRobinCandidate(candidates, second!.technicianId);
      expect(third?.technicianId).toBe(tech3Id);

      const fourth = selectRoundRobinCandidate(candidates, third!.technicianId);
      expect(fourth?.technicianId).toBe(tech1Id);
    });

    it("continues rotation after the previously assigned technician becomes inactive instead of resetting to index 0", () => {
      // Suppose tech2 was last assigned, then became inactive/unavailable
      const activeOnly = [candidates[0], candidates[2]]; // tech1, tech3
      const next = selectRoundRobinCandidate(activeOnly, tech2Id, {
        createdAt: candidates[1].memberCreatedAt,
        technicianId: tech2Id,
      });

      expect(next?.technicianId).toBe(tech3Id);
    });
  });

  describe("2. Least-loaded selection, workload filtering & deterministic tie-breaking", () => {
    it("selects the technician with the lowest active workload", () => {
      const workload = new Map<string, number>([
        [tech1Id, 4],
        [tech2Id, 1],
        [tech3Id, 3],
      ]);

      const chosen = selectLeastLoadedCandidate(candidates, workload);
      expect(chosen?.candidate.technicianId).toBe(tech2Id);
      expect(chosen?.activeTicketCount).toBe(1);
    });

    it("uses deterministic tie-breaking (lowest load -> earliest memberCreatedAt -> technicianId ASC)", () => {
      // Tie on load = 2 between tech2 (11:00) and tech3 (12:00) -> picks tech2
      const workloadByJoinOrder = new Map<string, number>([
        [tech1Id, 5],
        [tech2Id, 2],
        [tech3Id, 2],
      ]);
      const tieByTime = selectLeastLoadedCandidate(candidates, workloadByJoinOrder);
      expect(tieByTime?.candidate.technicianId).toBe(tech2Id);

      // Tie on load AND memberCreatedAt -> picks lowest technicianId lexicographically
      const sameTimestamp = new Date("2026-12-01T10:00:00.000Z");
      const sameTimeCandidates: TeamTechnicianCandidate[] = [
        { ...candidates[2], memberCreatedAt: sameTimestamp },
        { ...candidates[1], memberCreatedAt: sameTimestamp },
      ];
      const tieById = selectLeastLoadedCandidate(
        sameTimeCandidates,
        new Map([
          [tech2Id, 1],
          [tech3Id, 1],
        ])
      );
      expect(tieById?.candidate.technicianId).toBe(tech2Id);
    });

    it("excludes RESOLVED and CLOSED tickets when querying active technician workload", async () => {
      queryRawMock.mockResolvedValue([
        {
          id: teamAId,
          name: "Electrical",
          isActive: true,
          lastAssignedTechnicianId: null,
        },
      ]);
      teamMemberFindManyMock.mockResolvedValue(
        candidates.map((c) => ({
          createdAt: c.memberCreatedAt,
          technician: { id: c.technicianId, name: c.name, email: c.email },
        }))
      );
      ticketGroupByMock.mockResolvedValue([
        { assignedToId: tech1Id, _count: { _all: 2 } },
        { assignedToId: tech2Id, _count: { _all: 0 } },
        { assignedToId: tech3Id, _count: { _all: 1 } },
      ]);

      const res = await lockAndSelectTeamTechnician(
        txMock,
        orgAId,
        teamAId,
        "LEAST_LOADED"
      );

      expect(res.selected.technicianId).toBe(tech2Id);
      expect(res.activeTicketCount).toBe(0);
      expect(ticketGroupByMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organisationId: orgAId,
            assignedToId: { in: [tech1Id, tech2Id, tech3Id] },
            status: { notIn: [...INACTIVE_WORKLOAD_STATUSES] },
            mergedIntoId: null,
          }),
        })
      );
      expect(INACTIVE_WORKLOAD_STATUSES).toEqual([
        TicketStatus.RESOLVED,
        TicketStatus.CLOSED,
      ]);
    });
  });

  describe("3. Team eligibility, locking, validation, and isolation", () => {
    it("acquires a FOR UPDATE row lock on Team and filters inactive/unavailable technicians", async () => {
      queryRawMock.mockResolvedValue([
        {
          id: teamAId,
          name: "Plumbing",
          isActive: true,
          lastAssignedTechnicianId: tech1Id,
        },
      ]);
      teamMemberFindManyMock.mockResolvedValue([
        {
          createdAt: candidates[0].memberCreatedAt,
          technician: {
            id: tech1Id,
            name: "Tech One",
            email: "tech1@acme.com",
          },
        },
        {
          createdAt: candidates[2].memberCreatedAt,
          technician: {
            id: tech3Id,
            name: "Tech Three",
            email: "tech3@acme.com",
          },
        },
      ]);

      const res = await lockAndSelectTeamTechnician(
        txMock,
        orgAId,
        teamAId,
        "ROUND_ROBIN"
      );

      expect(queryRawMock).toHaveBeenCalledTimes(1);
      expect(teamMemberFindManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organisationId: orgAId,
            teamId: teamAId,
            isActive: true,
            technician: {
              organisationId: orgAId,
              role: UserRole.TECHNICIAN,
              isActive: true,
              isAvailable: true,
            },
          }),
        })
      );
      expect(res.selected.technicianId).toBe(tech3Id);
      expect(teamUpdateManyMock).toHaveBeenCalledWith({
        where: { id: teamAId, organisationId: orgAId },
        data: { lastAssignedTechnicianId: tech3Id },
      });
    });

    it("throws 409 when no eligible active/available technicians exist in the team", async () => {
      queryRawMock.mockResolvedValue([
        {
          id: teamAId,
          name: "Empty Team",
          isActive: true,
          lastAssignedTechnicianId: null,
        },
      ]);
      teamMemberFindManyMock.mockResolvedValue([]);

      await expect(
        lockAndSelectTeamTechnician(txMock, orgAId, teamAId, "ROUND_ROBIN")
      ).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(teamUpdateManyMock).not.toHaveBeenCalled();
    });

    it("blocks cross-team manual assignment when ticket belongs to a team", async () => {
      ticketFindFirstMock.mockResolvedValue({
        id: ticketId,
        organisationId: orgAId,
        status: TicketStatus.TRIAGED,
        assignedToId: null,
        teamId: teamAId,
        propertyId: propId,
      });
      userFindUniqueMock.mockResolvedValue({
        id: tech2Id,
        organisationId: orgAId,
        role: UserRole.TECHNICIAN,
        name: "Other Team Tech",
        email: "tech2@acme.com",
        isActive: true,
        isAvailable: true,
      });
      teamFindUniqueMock.mockResolvedValue({ id: teamAId, isActive: true });
      teamMemberFindFirstMock.mockResolvedValue(null); // not a member of teamA

      await expect(
        assignTicket(
          ticketId,
          orgAId,
          { technicianId: tech2Id, strategy: "MANUAL" },
          adminActor
        )
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(ticketUpdateManyMock).not.toHaveBeenCalled();
    });

    it("blocks cross-team automatic assignment when payload teamId differs from ticket.teamId", async () => {
      ticketFindFirstMock.mockResolvedValue({
        id: ticketId,
        organisationId: orgAId,
        status: TicketStatus.TRIAGED,
        assignedToId: null,
        teamId: teamAId,
        propertyId: propId,
      });

      await expect(
        assignTicket(
          ticketId,
          orgAId,
          { teamId: teamBId, strategy: "ROUND_ROBIN" },
          adminActor
        )
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(queryRawMock).not.toHaveBeenCalled();
    });

    it("blocks cross-tenant team lookup in lockAndSelectTeamTechnician", async () => {
      queryRawMock.mockResolvedValue([]);

      await expect(
        lockAndSelectTeamTechnician(txMock, orgBId, teamAId, "ROUND_ROBIN")
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it("enforces permissions for residents and technicians on assignment and auto-assign on create", async () => {
      await expect(
        assignTicket(
          ticketId,
          orgAId,
          { teamId: teamAId, strategy: "ROUND_ROBIN" },
          residentActor
        )
      ).rejects.toMatchObject({ statusCode: 403 });

      await expect(
        assignTicket(
          ticketId,
          orgAId,
          { teamId: teamAId, strategy: "LEAST_LOADED" },
          techActor
        )
      ).rejects.toMatchObject({ statusCode: 403 });

      await expect(
        createTicket(orgAId, residentActor, {
          title: "Broken pipe",
          description: "Pipe leaking under sink",
          priority: "HIGH",
          propertyId: propId,
          unitId,
          teamId: teamAId,
          assignmentStrategy: "ROUND_ROBIN",
        })
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    it("validates assignment strategies and payloads via Zod schemas", () => {
      expect(
        assignTicketSchema.safeParse({ strategy: "INVALID_STRATEGY" }).success
      ).toBe(false);
      expect(
        assignTicketSchema.safeParse({ strategy: "ROUND_ROBIN", technicianId: tech1Id })
          .success
      ).toBe(false);
      expect(
        assignTicketSchema.safeParse({ technicianId: tech1Id }).success
      ).toBe(true);
      expect(
        assignTicketSchema.safeParse({ strategy: "LEAST_LOADED", teamId: teamAId })
          .success
      ).toBe(true);
      expect(
        createTicketSchema.safeParse({
          title: "Valid ticket",
          description: "Valid description here",
          propertyId: propId,
          unitId,
          assignmentStrategy: "ROUND_ROBIN",
        }).success
      ).toBe(false); // missing teamId
    });

    it("supports auto-assignment on createTicket and records audit/event history", async () => {
      propertyFindFirstMock.mockResolvedValue({ id: propId, organisationId: orgAId });
      unitFindFirstMock.mockResolvedValue({
        id: unitId,
        propertyId: propId,
        organisationId: orgAId,
      });
      queryRawMock.mockResolvedValue([
        {
          id: teamAId,
          name: "Electrical",
          isActive: true,
          lastAssignedTechnicianId: null,
        },
      ]);
      teamMemberFindManyMock.mockResolvedValue([
        {
          createdAt: candidates[0].memberCreatedAt,
          technician: {
            id: tech1Id,
            name: "Tech One",
            email: "tech1@acme.com",
          },
        },
      ]);
      ticketCreateMock.mockImplementation(async ({ data }: { data: any }) => ({
        id: ticketId,
        ...data,
        mergedIntoId: null,
        slaPausedAt: null,
        slaWarningSentAt: null,
        slaEscalatedAt: null,
        team: { id: teamAId, name: "Electrical" },
        assignedTo: {
          id: tech1Id,
          name: "Tech One",
          email: "tech1@acme.com",
          role: UserRole.TECHNICIAN,
        },
      }));

      const ticket = await createTicket(orgAId, adminActor, {
        title: "Panel tripped",
        description: "Main breaker in building A tripped",
        priority: TicketPriority.URGENT,
        category: "Electrical",
        propertyId: propId,
        unitId,
        teamId: teamAId,
        assignmentStrategy: AssignmentStrategy.ROUND_ROBIN,
      });

      expect(ticket.status).toBe(TicketStatus.ASSIGNED);
      expect(ticket.assignedToId).toBe(tech1Id);
      expect(ticket.teamId).toBe(teamAId);
      expect(ticketEventCreateMock).toHaveBeenCalledTimes(2);
      expect(auditLogCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "TICKET_AUTO_ASSIGNED",
            entityId: ticketId,
          }),
        })
      );
    });

    it("rejects inactive or unavailable technicians on manual assignment while preserving compatibility with omitted flags", async () => {
      ticketFindFirstMock.mockResolvedValueOnce({
        id: ticketId,
        organisationId: orgAId,
        status: TicketStatus.TRIAGED,
        assignedToId: null,
        teamId: null,
        propertyId: propId,
      });
      userFindUniqueMock.mockResolvedValueOnce({
        id: tech1Id,
        organisationId: orgAId,
        role: UserRole.TECHNICIAN,
        name: "Inactive Tech",
        email: "inactive@acme.com",
        isActive: false,
        isAvailable: true,
      });

      await expect(
        assignTicket(ticketId, orgAId, tech1Id, adminActor)
      ).rejects.toMatchObject({ statusCode: 400 });

      ticketFindFirstMock.mockResolvedValueOnce({
        id: ticketId,
        organisationId: orgAId,
        status: TicketStatus.TRIAGED,
        assignedToId: null,
        teamId: null,
        propertyId: propId,
      });
      userFindUniqueMock.mockResolvedValueOnce({
        id: tech2Id,
        organisationId: orgAId,
        role: UserRole.TECHNICIAN,
        name: "Unavailable Tech",
        email: "unavailable@acme.com",
        isActive: true,
        isAvailable: false,
      });

      await expect(
        assignTicket(ticketId, orgAId, tech2Id, adminActor)
      ).rejects.toMatchObject({ statusCode: 400 });

      ticketFindFirstMock.mockResolvedValueOnce({
        id: ticketId,
        organisationId: orgAId,
        status: TicketStatus.TRIAGED,
        assignedToId: null,
        teamId: null,
        propertyId: propId,
      });
      userFindUniqueMock.mockResolvedValueOnce({
        id: tech3Id,
        organisationId: orgAId,
        role: UserRole.TECHNICIAN,
        name: "Legacy Mock Tech",
        email: "legacy@acme.com",
      });
      ticketFindUniqueOrThrowMock.mockResolvedValueOnce({
        id: ticketId,
        organisationId: orgAId,
        status: TicketStatus.ASSIGNED,
        assignedToId: tech3Id,
        teamId: null,
      });

      const assigned = await assignTicket(ticketId, orgAId, tech3Id, adminActor);
      expect(assigned.assignedToId).toBe(tech3Id);
      expect(assigned.status).toBe(TicketStatus.ASSIGNED);
    });
  });
});
