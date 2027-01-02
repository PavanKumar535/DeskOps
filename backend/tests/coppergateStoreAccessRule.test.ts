import { beforeEach, describe, expect, it, vi } from "vitest";
import { TicketPriority, TicketStatus, UserRole } from "../src/generated/prisma/enums";
import type { AuthenticatedUser } from "../src/types/express";

const {
  userFindUniqueMock,
  ticketFindManyMock,
  ticketFindUniqueMock,
  ticketFindFirstMock,
  ticketFindUniqueOrThrowMock,
  ticketUpdateManyMock,
  ticketCreateMock,
  ticketEventCreateMock,
  ticketEventFindManyMock,
  propertyFindFirstMock,
  unitFindFirstMock,
  queryRawMock,
  syncTicketSlaJobsMock,
  getTicketSlaDisplayStateMock,
  txMock,
} = vi.hoisted(() => {
  const userFindUniqueMock = vi.fn();
  const ticketFindManyMock = vi.fn();
  const ticketFindUniqueMock = vi.fn();
  const ticketFindFirstMock = vi.fn();
  const ticketFindUniqueOrThrowMock = vi.fn();
  const ticketUpdateManyMock = vi.fn();
  const ticketCreateMock = vi.fn();
  const ticketEventCreateMock = vi.fn();
  const ticketEventFindManyMock = vi.fn();
  const propertyFindFirstMock = vi.fn();
  const unitFindFirstMock = vi.fn();
  const queryRawMock = vi.fn();
  const syncTicketSlaJobsMock = vi.fn();
  const getTicketSlaDisplayStateMock = vi.fn();

  const txMock = {
    ticket: {
      findFirst: ticketFindFirstMock,
      findUniqueOrThrow: ticketFindUniqueOrThrowMock,
      updateMany: ticketUpdateManyMock,
      create: ticketCreateMock,
    },
    ticketEvent: {
      create: ticketEventCreateMock,
    },
    property: {
      findFirst: propertyFindFirstMock,
    },
    unit: {
      findFirst: unitFindFirstMock,
    },
  };

  return {
    userFindUniqueMock,
    ticketFindManyMock,
    ticketFindUniqueMock,
    ticketFindFirstMock,
    ticketFindUniqueOrThrowMock,
    ticketUpdateManyMock,
    ticketCreateMock,
    ticketEventCreateMock,
    ticketEventFindManyMock,
    propertyFindFirstMock,
    unitFindFirstMock,
    queryRawMock,
    syncTicketSlaJobsMock,
    getTicketSlaDisplayStateMock,
    txMock,
  };
});

vi.mock("../src/lib/prisma", () => ({
  default: {
    user: {
      findUnique: userFindUniqueMock,
    },
    ticket: {
      findMany: ticketFindManyMock,
      findUnique: ticketFindUniqueMock,
      findFirst: ticketFindFirstMock,
      findUniqueOrThrow: ticketFindUniqueOrThrowMock,
      updateMany: ticketUpdateManyMock,
      create: ticketCreateMock,
    },
    ticketEvent: {
      create: ticketEventCreateMock,
      findMany: ticketEventFindManyMock,
    },
    property: {
      findFirst: propertyFindFirstMock,
    },
    unit: {
      findFirst: unitFindFirstMock,
    },
    $queryRaw: queryRawMock,
    $transaction: vi.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
  },
}));

vi.mock("../src/services/sla.service", () => ({
  calculateSlaDeadline: vi.fn(() => new Date("2027-01-03T12:00:00.000Z")),
  calculateSlaDeadlineForProperty: vi.fn(async () => new Date("2027-01-03T12:00:00.000Z")),
  calculateBusinessSlaResumeWindow: vi.fn(),
  isBusinessSlaWindow: vi.fn(() => false),
  getTicketSlaDisplayState: getTicketSlaDisplayStateMock,
  syncTicketSlaJobs: syncTicketSlaJobsMock,
}));

vi.mock("../src/services/businessHours.service", () => ({
  getOptionalPropertyBusinessHoursConfig: vi.fn(async () => null),
}));

vi.mock("../src/services/assignment.service", () => ({
  lockAndSelectTeamTechnician: vi.fn(),
}));

vi.mock("../src/services/routing.service", () => ({
  matchRoutingRuleInTransaction: vi.fn(async () => ({ matched: false })),
}));

vi.mock("../src/services/survey.service", () => ({
  issueSatisfactionSurveyForTicket: vi.fn(async () => ({ survey: null, token: null })),
}));

vi.mock("../src/services/oncall.service", () => ({
  dispatchUrgentOnCallPage: vi.fn(async () => ({ queued: false })),
  isInQuietHours: vi.fn(() => false),
}));

import {
  closeTicket,
  createTicket,
  getTicketById,
  getTicketEvents,
  getTickets,
  getUserStoreId,
  updateTicketSlaDeadline,
} from "../src/services/ticket.service";

/**
 * Dedicated automated tests for documented client-specific rule FR-1.08
 * (Coppergate Retail Services), sourced from docs/technical-design.md Section 3.3:
 *
 * "Each ticket belongs to one physical store, and Store Managers can view and
 * close tickets only for their assigned store, while Head Office users can view
 * and close tickets across all stores within their organisation."
 *
 * Note: Phase 2 rule FR-2.08 must still be confirmed in the LogicVeda Team
 * Workspace ("Your client") once authenticated access is available.
 */
describe("FR-1.08 Coppergate Retail Services – Store Access & Closure Rule", () => {
  const orgAId = "org-acme-0001";
  const orgBId = "org-apex-0002";
  const storeBristolId = "store-bristol-0001";
  const storeOxfordId = "store-oxford-0002";
  const unitBristolId = "unit-bristol-101";
  const unitOxfordId = "unit-oxford-201";

  const bristolManager: AuthenticatedUser = {
    id: "user-bristol-mgr",
    name: "Bristol Manager",
    email: "manager.bristol@acme.com",
    role: UserRole.STAFF,
    organisationId: orgAId,
    unitId: unitBristolId,
  };

  const unassignedManager: AuthenticatedUser = {
    id: "user-unassigned-mgr",
    name: "Unassigned Manager",
    email: "manager.unassigned@acme.com",
    role: UserRole.STAFF,
    organisationId: orgAId,
    unitId: null,
  };

  const headOfficeAdmin: AuthenticatedUser = {
    id: "user-headoffice-admin",
    name: "Head Office Admin",
    email: "admin@acme.com",
    role: UserRole.ORG_ADMIN,
    organisationId: orgAId,
    unitId: null,
  };

  const otherOrgAdmin: AuthenticatedUser = {
    id: "user-apex-admin",
    name: "Apex Admin",
    email: "admin@apex.com",
    role: UserRole.ORG_ADMIN,
    organisationId: orgBId,
    unitId: null,
  };

  const residentUser: AuthenticatedUser = {
    id: "user-resident",
    name: "Resident",
    email: "resident@acme.com",
    role: UserRole.RESIDENT,
    organisationId: orgAId,
    unitId: unitBristolId,
  };

  const technicianUser: AuthenticatedUser = {
    id: "user-tech",
    name: "Technician",
    email: "tech@acme.com",
    role: UserRole.TECHNICIAN,
    organisationId: orgAId,
    unitId: null,
  };

  function makeTicket(overrides: Record<string, unknown> = {}) {
    return {
      id: "ticket-bristol-1",
      organisationId: orgAId,
      title: "Lighting fault in Store 1",
      description: "Main aisle lights flickering",
      status: TicketStatus.RESOLVED,
      priority: TicketPriority.HIGH,
      category: "Electrical",
      propertyId: storeBristolId,
      unitId: unitBristolId,
      createdById: residentUser.id,
      assignedToId: technicianUser.id,
      mergedIntoId: null,
      reopenUntil: null,
      slaStartedAt: new Date("2027-01-02T08:00:00.000Z"),
      slaDeadline: new Date("2027-01-02T16:00:00.000Z"),
      slaPausedAt: null,
      slaWarningSentAt: null,
      slaEscalatedAt: null,
      slaVersion: 2,
      createdAt: new Date("2027-01-02T08:00:00.000Z"),
      updatedAt: new Date("2027-01-02T09:00:00.000Z"),
      ...overrides,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    getTicketSlaDisplayStateMock.mockResolvedValue({});
    syncTicketSlaJobsMock.mockResolvedValue({
      warningScheduled: false,
      escalationScheduled: false,
    });
    userFindUniqueMock.mockImplementation(async ({ where }) => {
      const id = where.id_organisationId?.id;
      if (id === bristolManager.id && where.id_organisationId?.organisationId === orgAId) {
        return { id: bristolManager.id, unit: { propertyId: storeBristolId } };
      }
      if (id === unassignedManager.id && where.id_organisationId?.organisationId === orgAId) {
        return { id: unassignedManager.id, unit: null };
      }
      return null;
    });
  });

  it("derives Store Manager store identity server-side from user.unit.propertyId", async () => {
    await expect(getUserStoreId(bristolManager.id, orgAId)).resolves.toBe(storeBristolId);
    await expect(getUserStoreId(unassignedManager.id, orgAId)).resolves.toBeNull();
    await expect(getUserStoreId(bristolManager.id, orgBId)).resolves.toBeNull();
  });

  function makeListRow(overrides: Record<string, unknown> = {}) {
    return {
      ...makeTicket(overrides),
      property_name: "Bristol Store",
      property_address: "1 High St",
      unit_unitNumber: "101",
      team_name: null,
      creator_name: residentUser.name,
      creator_email: residentUser.email,
      creator_role: residentUser.role,
      assigned_name: technicianUser.name,
      assigned_email: technicianUser.email,
      assigned_role: technicianUser.role,
      teamId: null,
    };
  }

  it("filters ticket listing strictly to the Store Manager's assigned store", async () => {
    const bristolRow = makeListRow();
    queryRawMock.mockResolvedValueOnce([bristolRow]);

    const result = await getTickets(orgAId, bristolManager);
    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].id).toBe(bristolRow.id);
    expect(result.tickets[0].propertyId).toBe(storeBristolId);
    expect(result.pagination).toEqual({
      limit: 25,
      hasMore: false,
      nextCursor: null,
    });
    const sqlArg = queryRawMock.mock.calls[0][0];
    expect(sqlArg.values).toContain(orgAId);
    expect(sqlArg.values).toContain(storeBristolId);
    expect(sqlArg.values).toContain(26);
  });

  it("denies ticket listing with 403 when a Store Manager has no assigned store", async () => {
    await expect(getTickets(orgAId, unassignedManager)).rejects.toMatchObject({
      statusCode: 403,
      message: "Forbidden: Store Manager is not assigned to a store",
    });
    expect(queryRawMock).not.toHaveBeenCalled();
  });

  it("allows Store Manager to view their own store's ticket and cloaks another store's ticket with 404", async () => {
    const ownTicket = makeTicket({ id: "t-bristol", propertyId: storeBristolId });
    const otherStoreTicket = makeTicket({ id: "t-oxford", propertyId: storeOxfordId, unitId: unitOxfordId });

    queryRawMock.mockResolvedValueOnce([ownTicket]);
    const retrieved = await getTicketById("t-bristol", orgAId, bristolManager);
    expect(retrieved.id).toBe("t-bristol");

    queryRawMock.mockResolvedValueOnce([otherStoreTicket]);
    await expect(getTicketById("t-oxford", orgAId, bristolManager)).rejects.toMatchObject({
      statusCode: 404,
      message: "Ticket not found",
    });
  });

  it("cloaks another store's ticket event history with 404 for Store Managers", async () => {
    ticketFindUniqueMock.mockResolvedValueOnce({
      id: "t-oxford",
      propertyId: storeOxfordId,
      createdById: residentUser.id,
      assignedToId: technicianUser.id,
    });

    await expect(getTicketEvents("t-oxford", orgAId, bristolManager)).rejects.toMatchObject({
      statusCode: 404,
      message: "Ticket not found",
    });
    expect(queryRawMock).not.toHaveBeenCalled();
  });

  it("allows Store Manager to close a RESOLVED ticket in their own store", async () => {
    const ownTicket = makeTicket({ id: "t-bristol-close", status: TicketStatus.RESOLVED });
    const closedTicket = makeTicket({ id: "t-bristol-close", status: TicketStatus.CLOSED, slaVersion: 3 });

    ticketFindFirstMock.mockResolvedValueOnce(ownTicket);
    ticketUpdateManyMock.mockResolvedValueOnce({ count: 1 });
    ticketFindUniqueOrThrowMock.mockResolvedValueOnce(closedTicket);
    ticketEventCreateMock.mockResolvedValueOnce({ id: "evt-1" });

    const result = await closeTicket("t-bristol-close", orgAId, bristolManager);
    expect(result.status).toBe(TicketStatus.CLOSED);
    expect(syncTicketSlaJobsMock).toHaveBeenCalledWith(closedTicket, {
      cancelOnly: true,
      previousSlaVersion: 2,
    });
  });

  it("rejects Store Manager closing another store's ticket with explicit 403", async () => {
    ticketFindFirstMock.mockResolvedValueOnce(
      makeTicket({ id: "t-oxford-close", propertyId: storeOxfordId, unitId: unitOxfordId })
    );

    await expect(closeTicket("t-oxford-close", orgAId, bristolManager)).rejects.toMatchObject({
      statusCode: 403,
      message: "Store managers can only close tickets for their own store",
    });
    expect(ticketUpdateManyMock).not.toHaveBeenCalled();
  });

  it("prevents Store Manager from creating a ticket under another store's propertyId", async () => {
    propertyFindFirstMock.mockResolvedValueOnce({ id: storeOxfordId, organisationId: orgAId });
    unitFindFirstMock.mockResolvedValueOnce({ id: unitOxfordId, propertyId: storeOxfordId, organisationId: orgAId });

    await expect(
      createTicket(orgAId, bristolManager, {
        title: "Cross-store ticket spoof attempt",
        description: "Attempting to create under Oxford store",
        priority: TicketPriority.MEDIUM,
        category: "HVAC",
        propertyId: storeOxfordId,
        unitId: unitOxfordId,
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "Store managers can only create tickets for their own store",
    });
    expect(ticketCreateMock).not.toHaveBeenCalled();
  });

  it("prevents Store Manager from updating SLA deadline on another store's ticket (404)", async () => {
    ticketFindFirstMock.mockResolvedValueOnce(
      makeTicket({ id: "t-oxford-sla", status: TicketStatus.IN_PROGRESS, propertyId: storeOxfordId })
    );

    await expect(
      updateTicketSlaDeadline(
        "t-oxford-sla",
        orgAId,
        bristolManager,
        "2027-01-04T12:00:00.000Z"
      )
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Ticket not found",
    });
    expect(ticketUpdateManyMock).not.toHaveBeenCalled();
  });

  it("allows Head Office (ORG_ADMIN) to view and close tickets across all stores within their organisation", async () => {
    queryRawMock.mockResolvedValueOnce([
      makeListRow({ id: "t-bristol", propertyId: storeBristolId }),
      makeListRow({ id: "t-oxford", propertyId: storeOxfordId }),
    ]);

    const list = await getTickets(orgAId, headOfficeAdmin);
    expect(list.tickets).toHaveLength(2);
    const sqlArg = queryRawMock.mock.calls[0][0];
    expect(sqlArg.values).toContain(orgAId);
    expect(sqlArg.values).not.toContain(storeBristolId);
    expect(sqlArg.values).toContain(26);

    const oxfordResolved = makeTicket({
      id: "t-oxford",
      propertyId: storeOxfordId,
      status: TicketStatus.RESOLVED,
    });
    const oxfordClosed = makeTicket({
      id: "t-oxford",
      propertyId: storeOxfordId,
      status: TicketStatus.CLOSED,
      slaVersion: 3,
    });
    ticketFindFirstMock.mockResolvedValueOnce(oxfordResolved);
    ticketUpdateManyMock.mockResolvedValueOnce({ count: 1 });
    ticketFindUniqueOrThrowMock.mockResolvedValueOnce(oxfordClosed);
    ticketEventCreateMock.mockResolvedValueOnce({ id: "evt-2" });

    const closed = await closeTicket("t-oxford", orgAId, headOfficeAdmin);
    expect(closed.status).toBe(TicketStatus.CLOSED);
  });

  it("blocks Head Office (ORG_ADMIN) from closing another organisation's ticket with 404", async () => {
    ticketFindFirstMock.mockResolvedValueOnce(null);

    await expect(closeTicket("t-bristol", orgBId, otherOrgAdmin)).rejects.toMatchObject({
      statusCode: 404,
      message: "Ticket not found",
    });
    expect(ticketUpdateManyMock).not.toHaveBeenCalled();
  });

  it("denies Residents and Technicians from closing tickets with 403", async () => {
    await expect(closeTicket("t-bristol", orgAId, residentUser)).rejects.toMatchObject({
      statusCode: 403,
      message: "Forbidden: You do not have permission to close tickets",
    });
    await expect(closeTicket("t-bristol", orgAId, technicianUser)).rejects.toMatchObject({
      statusCode: 403,
      message: "Forbidden: You do not have permission to close tickets",
    });
    expect(ticketFindFirstMock).not.toHaveBeenCalled();
  });
});
