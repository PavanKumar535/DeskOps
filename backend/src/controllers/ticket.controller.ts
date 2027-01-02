import { Request, Response, NextFunction } from "express";
import { sendSuccess, sendError } from "../utils/apiResponse";
import * as ticketService from "../services/ticket.service";
import { listTicketsQuerySchema } from "../schemas/ticket.schema";
import { TicketStatus, CommentVisibility } from "../generated/prisma/enums";
import * as commentService from "../services/comment.service";
import { emitTicketChanged } from "../socket";
import { getTicketSlaDisplayState } from "../services/sla.service";

function getParamId(req: Request): string {
  return Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
}

// 1. Create a ticket
export async function createTicketController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const ticket = await ticketService.createTicket(
      req.tenantId,
      req.user,
      req.body,
    );

    emitTicketChanged(req.tenantId, ticket.id, "created");

    return sendSuccess(res, { ticket }, "Ticket created successfully", 201);
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 2. List tenant-scoped tickets (cursor-paginated)
export async function getTickets(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const parsed = listTicketsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return sendError(
        res,
        firstIssue?.message || "Invalid query parameters",
        400,
      );
    }

    const { tickets, pagination } = await ticketService.getTickets(
      req.tenantId,
      req.user,
      parsed.data,
    );
    return sendSuccess(res, { tickets, pagination });
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 3. Get ticket by ID
export async function getTicketById(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const id = getParamId(req);
    const ticket = await ticketService.getTicketById(
      id,
      req.tenantId,
      req.user,
    );

    return sendSuccess(res, { ticket });
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 4. Triage ticket
export async function triageTicketController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const id = getParamId(req);
    const ticket = await ticketService.triageTicket(
      id,
      req.tenantId,
      req.user,
      req.body,
    );

    emitTicketChanged(req.tenantId, ticket.id, "triaged");

    return sendSuccess(res, { ticket }, "Ticket triaged successfully");
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 5. Assign ticket
export async function assignTicketController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const id = getParamId(req);
    const strategy =
      req.body.strategy ?? (req.body.technicianId ? "MANUAL" : undefined);

    const ticket = await ticketService.assignTicket(
      id,
      req.tenantId,
      req.body,
      req.user,
    );

    if (!ticket) {
      return sendError(res, "Ticket not found", 404);
    }

    emitTicketChanged(req.tenantId, ticket.id, "assigned");

    return sendSuccess(
      res,
      {
        ticket,
        assignment: {
          strategy,
          teamId: ticket.teamId ?? null,
          technicianId: ticket.assignedToId,
        },
      },
      "Ticket assigned successfully",
    );
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 6. Generic status transition
export async function updateTicketStatusController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const id = getParamId(req);
    const updatedTicket = await ticketService.updateTicketStatus({
      ticketId: id,
      organisationId: req.tenantId,
      actor: req.user,
      newStatus: req.body.status as TicketStatus,
    });

    emitTicketChanged(req.tenantId, updatedTicket.id, "status_updated");

    return sendSuccess(res, {
      ticket: { ...updatedTicket, ...await getTicketSlaDisplayState(updatedTicket) },
    }, "Ticket status updated");
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 7. Resolve ticket
export async function resolveTicketController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const id = getParamId(req);
    const ticket = await ticketService.resolveTicket(
      id,
      req.tenantId,
      req.user,
      req.body?.resolutionNotes,
    );

    emitTicketChanged(req.tenantId, ticket.id, "resolved");

    return sendSuccess(res, { ticket }, "Ticket marked as resolved");
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 8. Close ticket
export async function closeTicketController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const id = getParamId(req);
    const ticket = await ticketService.closeTicket(id, req.tenantId, req.user);

    emitTicketChanged(req.tenantId, ticket.id, "closed");

    return sendSuccess(res, { ticket }, "Ticket closed successfully");
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 9. Reopen ticket
export async function reopenTicketController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const id = getParamId(req);
    const ticket = await ticketService.reopenTicket(
      id,
      req.tenantId,
      req.user,
      req.body?.reason,
    );

    emitTicketChanged(req.tenantId, ticket.id, "reopened");

    return sendSuccess(res, { ticket }, "Ticket reopened successfully");
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 10. Get ticket timeline events
export async function getTicketEventsController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const id = getParamId(req);
    const events = await ticketService.getTicketEvents(
      id,
      req.tenantId,
      req.user,
    );

    return sendSuccess(res, { events });
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 11. Merge tickets
export async function mergeTicketsController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const originalTicketId = getParamId(req);
    const duplicateTicketId =
      req.body?.duplicateTicketId ??
      req.body?.duplicateId ??
      req.body?.ticketId;

    if (typeof duplicateTicketId !== "string" || !duplicateTicketId.trim()) {
      return sendError(res, "Duplicate ticket ID is required", 400);
    }

    const mergedTicket = await ticketService.mergeTickets(
      originalTicketId,
      duplicateTicketId,
      req.tenantId,
      req.user,
    );

    emitTicketChanged(req.tenantId, originalTicketId, "merged");
    emitTicketChanged(req.tenantId, duplicateTicketId, "merged");

    return sendSuccess(res, mergedTicket, "Tickets merged successfully");
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }

    next(err);
  }
}

// 12. Get ticket comments
export async function getTicketCommentsController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const comments = await commentService.getTicketComments(
      getParamId(req),
      req.tenantId,
      req.user,
    );

    return sendSuccess(res, { comments });
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 13. Create ticket comment
export async function createTicketCommentController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const { message, visibility } = req.body;

    if (
      typeof message !== "string" ||
      !message.trim() ||
      message.length > 10000
    ) {
      return sendError(res, "Valid comment message is required", 400);
    }

    const selectedVisibility =
      visibility === "INTERNAL"
        ? CommentVisibility.INTERNAL
        : visibility === "PUBLIC" || visibility === undefined
          ? CommentVisibility.PUBLIC
          : null;

    if (!selectedVisibility) {
      return sendError(res, "Invalid comment visibility", 400);
    }

    const comment = await commentService.createTicketComment(
      getParamId(req),
      req.tenantId,
      req.user,
      message,
      selectedVisibility,
    );

    emitTicketChanged(
      req.tenantId,
      getParamId(req),
      "comment_added",
      comment.visibility === CommentVisibility.INTERNAL
        ? "staff"
        : "organisation",
    );

    return sendSuccess(res, { comment }, "Comment added successfully", 201);
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

// 14. Update ticket SLA deadline
export async function updateTicketSlaController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const id = getParamId(req);
    const ticket = await ticketService.updateTicketSlaDeadline(
      id,
      req.tenantId,
      req.user,
      req.body.slaDeadline,
    );

    emitTicketChanged(req.tenantId, ticket.id, "sla_updated", "staff");

    return sendSuccess(res, { ticket }, "Ticket SLA deadline updated successfully");
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}
