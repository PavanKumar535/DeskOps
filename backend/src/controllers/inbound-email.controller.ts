
import { Request, Response } from "express";
import { timingSafeEqual } from "crypto";
import prisma from "../lib/prisma";
import { calculateSlaDeadlineForProperty, syncTicketSlaJobs } from "../services/sla.service";
import {
  UserRole,
  TicketStatus,
  TicketPriority,
  CommentVisibility,
} from "../generated/prisma/enums";

const REPLY_TOKEN_REGEX = /\[TICKET-REPLY:([a-f0-9-]+)\]/i;

function isValidWebhookSecret(organisationId: string, supplied: string | undefined) {
  if (!supplied) return false;
  let tenantSecrets: unknown;
  try {
    tenantSecrets = JSON.parse(process.env.INBOUND_EMAIL_WEBHOOK_SECRETS || "{}");
  } catch {
    return false;
  }
  if (!tenantSecrets || typeof tenantSecrets !== "object" || Array.isArray(tenantSecrets)) {
    return false;
  }
  const configured = (tenantSecrets as Record<string, unknown>)[organisationId];
  if (typeof configured !== "string" || !configured.trim() || !supplied.trim()) {
  return false;
}
  const expectedBuffer = Buffer.from(configured);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer);
}

export async function inboundEmailController(
  req: Request,
  res: Response
) {
  try {
    const requestedOrganisationId = req.body?.organisationId;
    if (
      typeof requestedOrganisationId !== "string" ||
      !isValidWebhookSecret(requestedOrganisationId, req.header("x-webhook-secret"))
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid webhook credentials",
      });
    }

    const {
      organisationId: payloadOrganisationId,
      providerMessageId,
      fromEmail,
      subject,
      body,
    } = req.body ?? {};

    const organisationId = payloadOrganisationId as string;

    if (
      !organisationId ||
      !providerMessageId ||
      !fromEmail ||
      !subject ||
      !body ||
      typeof body !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Missing or invalid email fields",
      });
    }

    const senderEmail = String(fromEmail).trim().toLowerCase();
    const cleanSubject = String(subject).trim();
    const cleanMessageId = String(providerMessageId).trim();

    const replyMatch = cleanSubject.match(REPLY_TOKEN_REGEX);
    const replyToken = replyMatch?.[1] ?? null;

    const result = await prisma.$transaction(async (tx) => {
      // Find the sender inside the supplied organisation.
      const resident = await tx.user.findFirst({
        where: {
          email: { equals: senderEmail, mode: "insensitive" },
          organisationId,
        },
      });

      if (!resident || resident.role !== UserRole.RESIDENT) {
        throw new Error("SENDER_NOT_REGISTERED");
      }

      // Store the provider ID first. The unique constraint prevents
      // the same provider message from being processed twice.
      const inboundEmail = await tx.inboundEmail.create({
        data: {
          organisationId,
          providerMessageId: cleanMessageId,
          fromEmail: senderEmail,
          subject: cleanSubject,
          body,
          replyToken,
        },
      });

      // Reply to an existing ticket.
      if (replyToken) {
        const ticket = await tx.ticket.findFirst({
          where: {
            organisationId,
            replyToken,
          },
        });

        if (!ticket) {
          throw new Error("TICKET_NOT_FOUND");
        }

        // Only the ticket creator or a Resident of the same unit
        // can reply through email.
        if (
          ticket.createdById !== resident.id &&
          (!resident.unitId || ticket.unitId !== resident.unitId)
        ) {
          throw new Error("SENDER_NOT_ALLOWED");
        }

        const comment = await tx.comment.create({
          data: {
            organisationId,
            ticketId: ticket.id,
            authorId: resident.id,
            message: body.trim(),
            visibility: CommentVisibility.PUBLIC,
          },
        });

        await tx.inboundEmail.update({
          where: { id: inboundEmail.id },
          data: { ticketId: ticket.id },
        });

        return {
          type: "reply" as const,
          ticketId: ticket.id,
          commentId: comment.id,
        };
      }

      // A new ticket requires a Resident with an assigned unit.
      if (!resident.unitId) {
        throw new Error("RESIDENT_UNIT_NOT_ASSIGNED");
      }

      const unit = await tx.unit.findFirst({
        where: {
          id: resident.unitId,
          organisationId,
        },
      });

      if (!unit) {
        throw new Error("UNIT_NOT_FOUND");
      }

      const now = new Date();
      const slaDeadline = await calculateSlaDeadlineForProperty(now, TicketPriority.MEDIUM, unit.propertyId, organisationId);

      const ticket = await tx.ticket.create({
        data: {
          organisationId,
          title: cleanSubject.replace(REPLY_TOKEN_REGEX, "").trim() || "Email Support Request",
          description: body.trim(),
          priority: TicketPriority.MEDIUM,
          category: "Email",
          status: TicketStatus.NEW,
          propertyId: unit.propertyId,
          unitId: unit.id,
          createdById: resident.id,
          slaStartedAt: now,
          slaDeadline,
          slaVersion: 1,
        },
      });

      await tx.ticketEvent.create({
        data: {
          organisationId,
          ticketId: ticket.id,
          actorId: resident.id,
          eventType: "TICKET_CREATED",
          newStatus: TicketStatus.NEW,
          description: `Ticket created through inbound email from ${senderEmail}`,
        },
      });

      await tx.inboundEmail.update({
        where: { id: inboundEmail.id },
        data: { ticketId: ticket.id },
      });

      return {
        type: "new_ticket" as const,
        ticketId: ticket.id,
        ticket,
      };
    });

    if (result.type === "new_ticket") {
      await syncTicketSlaJobs(result.ticket);
    }

    const responseData =
      result.type === "new_ticket"
        ? { type: result.type, ticketId: result.ticketId }
        : result;

    return res.status(200).json({
      success: true,
      message: "Inbound email processed successfully",
      data: responseData,
    });
  } catch (error: any) {
    // Duplicate provider message ID: treat it as already processed.
    if (error?.code === "P2002") {
      return res.status(200).json({
        success: true,
        message: "Duplicate email ignored",
        duplicate: true,
      });
    }

    const knownErrors: Record<string, { status: number; message: string }> = {
      SENDER_NOT_REGISTERED: {
        status: 404,
        message: "Sender is not a registered Resident in this organisation",
      },
      TICKET_NOT_FOUND: {
        status: 404,
        message: "Ticket reply token was not found",
      },
      SENDER_NOT_ALLOWED: {
        status: 403,
        message: "Sender is not allowed to reply to this ticket",
      },
      RESIDENT_UNIT_NOT_ASSIGNED: {
        status: 400,
        message: "Resident does not have an assigned unit",
      },
      UNIT_NOT_FOUND: {
        status: 404,
        message: "Resident unit was not found",
      },
    };

    const known = knownErrors[error?.message];

    if (known) {
      return res.status(known.status).json({
        success: false,
        message: known.message,
      });
    }

    console.error("Inbound email error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to process inbound email",
    });
  }
}
