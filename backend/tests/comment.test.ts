
import { describe, it, expect, vi, beforeEach } from "vitest";

const { findManyMock, createMock, getTicketByIdMock } = vi.hoisted(() => ({
  findManyMock: vi.fn(),
  createMock: vi.fn(),
  getTicketByIdMock: vi.fn(),
}));

vi.mock("../src/lib/prisma", () => ({
  default: {
    comment: {
      findMany: findManyMock,
      create: createMock,
    },
  },
}));

vi.mock("../src/services/ticket.service", () => ({
  getTicketById: getTicketByIdMock,
  createServiceError: (message: string, statusCode: number) =>
    Object.assign(new Error(message), { statusCode }),
}));

import {
  getTicketComments,
  createTicketComment,
} from "../src/services/comment.service";

import {
  UserRole,
  CommentVisibility,
} from "../src/generated/prisma/enums";

import type { AuthenticatedUser } from "../src/types/express";

const resident: AuthenticatedUser = {
  id: "resident-1",
  email: "resident@test.com",
  name: "Test Resident",
  role: UserRole.RESIDENT,
  organisationId: "org-1",
};

const staff: AuthenticatedUser = {
  id: "staff-1",
  email: "staff@test.com",
  name: "Test Staff",
  role: UserRole.STAFF,
  organisationId: "org-1",
};

describe("Comment Service Security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getTicketByIdMock.mockResolvedValue({ id: "ticket-1" });
    findManyMock.mockResolvedValue([]);
    createMock.mockResolvedValue({ id: "comment-1" });
  });

  it("should return only PUBLIC comments to residents", async () => {
    await getTicketComments("ticket-1", "org-1", resident);

    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ticketId: "ticket-1",
          organisationId: "org-1",
          visibility: CommentVisibility.PUBLIC,
        }),
      })
    );
  });

  it("should allow staff to see PUBLIC and INTERNAL comments", async () => {
    await getTicketComments("ticket-1", "org-1", staff);

    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ticketId: "ticket-1",
          organisationId: "org-1",
        },
      })
    );
  });

  it("should reject INTERNAL comments created by residents", async () => {
    await expect(
      createTicketComment(
        "ticket-1",
        "org-1",
        resident,
        "Internal message",
        CommentVisibility.INTERNAL
      )
    ).rejects.toMatchObject({
      message: "Residents cannot create internal comments",
      statusCode: 403,
    });

    expect(createMock).not.toHaveBeenCalled();
  });

  it("should allow residents to create PUBLIC comments", async () => {
    await createTicketComment(
      "ticket-1",
      "org-1",
      resident,
      "Public message",
      CommentVisibility.PUBLIC
    );

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          authorId: "resident-1",
          message: "Public message",
          visibility: CommentVisibility.PUBLIC,
        }),
      })
    );
  });

  it("should reject empty comments", async () => {
    await expect(
      createTicketComment(
        "ticket-1",
        "org-1",
        resident,
        "   ",
        CommentVisibility.PUBLIC
      )
    ).rejects.toMatchObject({
      message: "Comment message is required",
      statusCode: 400,
    });

    expect(createMock).not.toHaveBeenCalled();
  });
});
