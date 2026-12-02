import prisma from "../lib/prisma";
import { CommentVisibility, UserRole } from "../generated/prisma/enums";
import { AuthenticatedUser } from "../types/express";
import { getTicketById, createServiceError } from "./ticket.service";

export async function getTicketComments(
  ticketId: string,
  organisationId: string,
  user: AuthenticatedUser
) {
  // Reuse existing ticket access and tenant checks.
  await getTicketById(ticketId, organisationId, user);

  return prisma.comment.findMany({
    where: {
      ticketId,
      organisationId,
      ...(user.role === UserRole.RESIDENT
        ? { visibility: CommentVisibility.PUBLIC }
        : {}),
    },
    include: {
      author: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function createTicketComment(
  ticketId: string,
  organisationId: string,
  user: AuthenticatedUser,
  message: string,
  visibility: CommentVisibility
) {
  await getTicketById(ticketId, organisationId, user);

  if (
    user.role === UserRole.RESIDENT &&
    visibility === CommentVisibility.INTERNAL
  ) {
    throw createServiceError(
      "Residents cannot create internal comments",
      403
    );
  }

  const cleanMessage = message.trim();

  if (!cleanMessage) {
    throw createServiceError("Comment message is required", 400);
  }

  return prisma.comment.create({
    data: {
      organisationId,
      ticketId,
      authorId: user.id,
      message: cleanMessage,
      visibility,
    },
    include: {
      author: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
        },
      },
    },
  });
}