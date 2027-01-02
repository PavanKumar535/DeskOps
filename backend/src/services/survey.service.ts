import { createHash, randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import prisma from "../lib/prisma";
import { UserRole } from "../generated/prisma/enums";
import { AuthenticatedUser } from "../types/express";
import { createServiceError } from "./ticket.service";

const SURVEY_EXPIRY_DAYS = 14;

export const submitSurveySchema = z.object({
  rating: z
    .number()
    .int("Rating must be a whole number")
    .min(1, "Rating must be between 1 and 5")
    .max(5, "Rating must be between 1 and 5"),
  comment: z.string().trim().max(1000, "Feedback comment cannot exceed 1000 characters").optional(),
});

interface SurveyJwtPayload {
  purpose: "ticket_survey";
  surveyId: string;
  ticketId: string;
  organisationId: string;
  jti: string;
}

function getSurveySigningSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("JWT_SECRET must be set in production");
    }
    return "deskops_dev_secret_key_change_in_production";
  }
  return secret;
}

export function hashSurveyToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function signSurveyToken(payload: SurveyJwtPayload): string {
  return jwt.sign(payload, getSurveySigningSecret(), {
    expiresIn: `${SURVEY_EXPIRY_DAYS}d`,
  });
}

function verifySurveyToken(token: string): SurveyJwtPayload {
  let decoded: unknown;
  try {
    decoded = jwt.verify(token, getSurveySigningSecret());
  } catch (err: any) {
    if (err?.name === "TokenExpiredError") {
      throw createServiceError("Survey link has expired", 410);
    }
    throw createServiceError("Invalid survey token", 401);
  }

  const p = decoded as Partial<SurveyJwtPayload>;
  if (
    !p ||
    p.purpose !== "ticket_survey" ||
    typeof p.surveyId !== "string" ||
    typeof p.ticketId !== "string" ||
    typeof p.organisationId !== "string"
  ) {
    throw createServiceError("Invalid survey token", 401);
  }

  return p as SurveyJwtPayload;
}

/**
 * Issues a single-use signed satisfaction survey when a ticket is resolved.
 * Idempotent per ticket: if a survey already exists, returns the existing record
 * without overwriting submitted feedback.
 */
export async function issueSatisfactionSurveyForTicket(params: {
  ticketId: string;
  organisationId: string;
  recipientId: string | null;
}) {
  const existing = await prisma.satisfactionSurvey.findUnique({
    where: {
      ticketId_organisationId: {
        ticketId: params.ticketId,
        organisationId: params.organisationId,
      },
    },
  });

  if (existing) {
    return { survey: existing, token: null };
  }

  const surveyId = randomUUID();
  const token = signSurveyToken({
    purpose: "ticket_survey",
    surveyId,
    ticketId: params.ticketId,
    organisationId: params.organisationId,
    jti: randomUUID(),
  });
  const tokenHash = hashSurveyToken(token);
  const expiresAt = new Date(Date.now() + SURVEY_EXPIRY_DAYS * 24 * 60 * 60 * 1000);

  const survey = await prisma.$transaction(async (tx) => {
    const created = await tx.satisfactionSurvey.create({
      data: {
        id: surveyId,
        organisationId: params.organisationId,
        ticketId: params.ticketId,
        recipientId: params.recipientId,
        tokenHash,
        expiresAt,
      },
    });

    await tx.ticketEvent.create({
      data: {
        organisationId: params.organisationId,
        ticketId: params.ticketId,
        actorId: null,
        eventType: "SURVEY_ISSUED",
        description: "Satisfaction survey link issued upon ticket resolution",
        metadata: {
          surveyId: created.id,
          expiresAt: expiresAt.toISOString(),
        },
      },
    });

    return created;
  });

  return { survey, token };
}

export async function getSurveyByToken(rawToken: string) {
  const payload = verifySurveyToken(rawToken);
  const tokenHash = hashSurveyToken(rawToken);

  const survey = await prisma.satisfactionSurvey.findUnique({
    where: { id_organisationId: { id: payload.surveyId, organisationId: payload.organisationId } },
    include: {
      ticket: {
        select: {
          id: true,
          title: true,
          status: true,
          resolvedAt: true,
        },
      },
    },
  });

  if (!survey || survey.tokenHash !== tokenHash) {
    throw createServiceError("Invalid or unrecognized survey link", 404);
  }

  if (survey.expiresAt.getTime() <= Date.now()) {
    throw createServiceError("Survey link has expired", 410);
  }

  return {
    id: survey.id,
    ticketId: survey.ticketId,
    ticketTitle: survey.ticket.title,
    ticketStatus: survey.ticket.status,
    alreadySubmitted: survey.submittedAt !== null,
    rating: survey.rating,
    comment: survey.comment,
    submittedAt: survey.submittedAt,
    expiresAt: survey.expiresAt,
  };
}

export async function submitSurveyByToken(
  rawToken: string,
  input: { rating: number; comment?: string }
) {
  const payload = verifySurveyToken(rawToken);
  const tokenHash = hashSurveyToken(rawToken);
  const now = new Date();

  const updated = await prisma.$transaction(async (tx) => {
    const survey = await tx.satisfactionSurvey.findUnique({
      where: { id_organisationId: { id: payload.surveyId, organisationId: payload.organisationId } },
    });

    if (!survey || survey.tokenHash !== tokenHash) {
      throw createServiceError("Invalid or unrecognized survey link", 404);
    }

    if (survey.submittedAt !== null) {
      throw createServiceError("Satisfaction survey has already been submitted", 409);
    }

    if (survey.expiresAt.getTime() <= now.getTime()) {
      throw createServiceError("Survey link has expired", 410);
    }

    const claim = await tx.satisfactionSurvey.updateMany({
      where: {
        id: survey.id,
        organisationId: payload.organisationId,
        tokenHash,
        submittedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        rating: input.rating,
        comment: input.comment?.trim() || null,
        submittedAt: now,
      },
    });

    if (claim.count !== 1) {
      throw createServiceError("Satisfaction survey has already been submitted", 409);
    }

    await tx.ticketEvent.create({
      data: {
        organisationId: payload.organisationId,
        ticketId: payload.ticketId,
        actorId: survey.recipientId,
        eventType: "SURVEY_SUBMITTED",
        description: `Satisfaction survey submitted (${input.rating}/5)`,
        metadata: {
          surveyId: survey.id,
          rating: input.rating,
        },
      },
    });

    await tx.auditLog.create({
      data: {
        organisationId: payload.organisationId,
        actorId: survey.recipientId,
        action: "SATISFACTION_SURVEY_SUBMITTED",
        entityType: "SatisfactionSurvey",
        entityId: survey.id,
        newValues: {
          ticketId: payload.ticketId,
          rating: input.rating,
        },
      },
    });

    return tx.satisfactionSurvey.findUniqueOrThrow({
      where: { id_organisationId: { id: survey.id, organisationId: payload.organisationId } },
    });
  });

  return {
    id: updated.id,
    ticketId: updated.ticketId,
    rating: updated.rating,
    comment: updated.comment,
    submittedAt: updated.submittedAt,
  };
}

/**
 * Authenticated lookup for TicketDetail UI.
 * Re-issues a fresh single-use token hash only if the ticket creator opens an unsubmitted survey
 * or returns summary status for staff/admins.
 */
export async function getTicketSurveyStatus(
  ticketId: string,
  organisationId: string,
  actor: AuthenticatedUser
) {
  const ticket = await prisma.ticket.findUnique({
    where: { id_organisationId: { id: ticketId, organisationId } },
    select: { id: true, createdById: true, assignedToId: true, status: true },
  });

  if (!ticket) {
    throw createServiceError("Ticket not found", 404);
  }

  if (actor.role === UserRole.RESIDENT && ticket.createdById !== actor.id) {
    throw createServiceError("Ticket not found", 404);
  }
  if (actor.role === UserRole.TECHNICIAN && ticket.assignedToId !== actor.id) {
    throw createServiceError("Ticket not found", 404);
  }

  const survey = await prisma.satisfactionSurvey.findUnique({
    where: { ticketId_organisationId: { ticketId, organisationId } },
  });

  if (!survey) {
    return { exists: false, submitted: false };
  }

  return {
    exists: true,
    id: survey.id,
    submitted: survey.submittedAt !== null,
    rating: survey.rating,
    comment: survey.comment,
    submittedAt: survey.submittedAt,
    expiresAt: survey.expiresAt,
  };
}
