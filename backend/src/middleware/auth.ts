import { Request, Response, NextFunction } from "express";
import { verifyToken } from "../utils/jwt";
import { sendError } from "../utils/apiResponse";
import prisma from "../lib/prisma";
import { UserRole } from "../generated/prisma/enums";

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return sendError(res, "Authentication required", 401);
  }

  const token = authHeader.substring(7).trim();

  if (!token) {
    return sendError(res, "Authentication token missing", 401);
  }

  try {
    const decoded = verifyToken(token);
    const user = await prisma.user.findUnique({
      where: {
        id_organisationId: {
          id: decoded.id,
          organisationId: decoded.organisationId,
        },
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        organisationId: true,
        unitId: true,
        tokenVersion: true,
      },
    });

    if (!user || user.tokenVersion !== (decoded.tokenVersion ?? 0)) {
      return sendError(res, "Invalid or revoked authentication token", 401);
    }

    req.user = user;
    return next();
  } catch (err: any) {
    if (err.name === "TokenExpiredError") {
      return sendError(res, "Token has expired", 401);
    }
    if (err.name === "JsonWebTokenError" || err.name === "NotBeforeError") {
      return sendError(res, "Invalid authentication token", 401);
    }
    return next(err);
  }
}

export function requireOrganisationAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== UserRole.ORG_ADMIN) {
    return sendError(res, "Organisation administrator access required", 403);
  }
  return next();
}
