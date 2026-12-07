import { Request, Response, NextFunction } from "express";
import prisma from "../lib/prisma";
import { comparePassword } from "../utils/password";
import { signToken } from "../utils/jwt";
import { sendSuccess, sendError } from "../utils/apiResponse";
import { LoginInput } from "../schemas/auth.schema";
import { disconnectUserSockets } from "../socket";
import { createHash, randomBytes } from "crypto";
import { CreateInvitationInput, RegistrationInput } from "../schemas/auth.schema";
import { hashPassword } from "../utils/password";
import { UserRole } from "../generated/prisma/enums";

const invitationError = "Invitation is invalid, expired, or already used";
const invitationTokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export async function createInvitation(
  req: Request<{}, {}, CreateInvitationInput>,
  res: Response,
  next: NextFunction
) {
  try {
    const { email, role, unitId } = req.body;
    const organisationId = req.user?.organisationId;
    const createdById = req.user?.id;
    if (!organisationId || !createdById) {
      return sendError(res, "Authentication required", 401);
    }

    if (role !== UserRole.TECHNICIAN && unitId) {
      const unit = await prisma.unit.findFirst({
        where: { id: unitId, organisationId },
        select: { id: true },
      });
      if (!unit) return sendError(res, "Invalid invitation details", 400);
    }

    const alreadyMember = await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true },
    });
    if (alreadyMember) return sendError(res, "Unable to create invitation", 409);

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
    await prisma.userInvitation.create({
      data: {
        organisationId,
        email,
        role,
        unitId: role === UserRole.TECHNICIAN ? null : unitId,
        tokenHash: invitationTokenHash(token),
        expiresAt,
        createdById,
      },
    });

    return sendSuccess(res, { invitationToken: token, expiresAt }, "Invitation created", 201);
  } catch (err) {
    next(err);
  }
}

export async function register(
  req: Request<{}, {}, RegistrationInput>,
  res: Response,
  next: NextFunction
) {
  try {
    const { invitationToken, name, email, password } = req.body;
    const invite = await prisma.userInvitation.findUnique({
      where: { tokenHash: invitationTokenHash(invitationToken) },
      select: {
        id: true,
        email: true,
        role: true,
        unitId: true,
        organisationId: true,
        expiresAt: true,
        acceptedAt: true,
        revokedAt: true,
      },
    });
    if (!invite || invite.acceptedAt || invite.revokedAt || invite.expiresAt <= new Date() || invite.email.trim().toLowerCase() !== email.trim().toLowerCase()) {
      return sendError(res, invitationError, 400);
    }

    const passwordHash = await hashPassword(password);
    const user = await prisma.$transaction(async (tx) => {
      const claimed = await tx.userInvitation.updateMany({
        where: { id: invite.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count !== 1) throw new Error("INVITATION_CLAIM_FAILED");

      return tx.user.create({
        data: {
          name,
          email: invite.email.trim().toLowerCase(),
          password: passwordHash,
          role: invite.role,
          organisationId: invite.organisationId,
          unitId: invite.unitId,
        },
        select: { id: true },
      });
    });

    return sendSuccess(res, { userId: user.id }, "Registration successful. You can now sign in.", 201);
  } catch (err: any) {
    if (err?.code === "P2002") {
      return sendError(res, "Unable to complete registration. Contact your organisation administrator.", 409);
    }
    if (err instanceof Error && err.message === "INVITATION_CLAIM_FAILED") {
      return sendError(res, invitationError, 400);
    }
    next(err);
  }
}

export async function login(req: Request<{}, {}, LoginInput>, res: Response, next: NextFunction) {
  try {
    const { email, password } = req.body;

    const user = await prisma.user.findFirst({
      where: {
        email: {
          equals: email.trim(),
          mode: "insensitive",
        },
      },
      include: {
        organisation: true,
      },
    });

    if (!user || !(await comparePassword(password, user.password))) {
      return sendError(res, "Invalid email or password", 401);
    }

    const token = signToken({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      organisationId: user.organisationId,
      tokenVersion: user.tokenVersion,
    });

    return sendSuccess(
      res,
      {
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          unitId: user.unitId,
          organisation: {
            id: user.organisation.id,
            name: user.organisation.name,
          },
        },
      },
      "Login successful"
    );
  } catch (err) {
    next(err);
  }
}

export async function logout(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.user) return sendError(res, "Authentication required", 401);
    const result = await prisma.user.updateMany({
      where: {
        id: req.user.id,
        organisationId: req.user.organisationId,
        tokenVersion: req.user.tokenVersion ?? 0,
      },
      data: { tokenVersion: { increment: 1 } },
    });
    if (result.count !== 1) {
      return sendError(res, "Session has already been revoked", 401);
    }
    disconnectUserSockets(req.user.organisationId, req.user.id);
    return sendSuccess(res, null, "Logged out successfully");
  } catch (err) {
    next(err);
  }
}

export async function getCurrentUser(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.user) {
      return sendError(res, "Authentication required", 401);
    }

    const user = await prisma.user.findFirst({
      where: {
        id: req.user.id,
        organisationId: req.user.organisationId,
      },
      include: {
        organisation: true,
      },
    });

    if (!user) {
      return sendError(res, "User not found", 404);
    }

    return sendSuccess(res, {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        unitId: user.unitId,
        organisation: {
          id: user.organisation.id,
          name: user.organisation.name,
        },
      },
    });
  } catch (err) {
    next(err);
  }
}
