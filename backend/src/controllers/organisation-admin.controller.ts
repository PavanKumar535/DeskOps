import { Request, Response, NextFunction } from "express";
import prisma from "../lib/prisma";
import { sendError, sendSuccess } from "../utils/apiResponse";

const pageValue = (value: unknown, fallback: number, max: number) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
};

export async function listOrganisationUsers(req: Request, res: Response, next: NextFunction) {
  try {
    const organisationId = req.user!.organisationId;
    const page = pageValue(req.query.page, 1, 100000);
    const pageSize = pageValue(req.query.pageSize, 20, 100);
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const role = typeof req.query.role === "string" ? req.query.role : undefined;
    const status = typeof req.query.status === "string" ? req.query.status.toLowerCase() : undefined;
    const orderBy = typeof req.query.sort === "string" ? req.query.sort : "createdAt";
    const direction = req.query.direction === "asc" ? "asc" : "desc";
    const allowedRoles = ["RESIDENT", "STAFF", "TECHNICIAN", "ORG_ADMIN"];
    if (role && !allowedRoles.includes(role)) return sendError(res, "Invalid role filter", 400);
    if (status && status !== "active") return sendError(res, "Invalid account status filter", 400);
    if (!["name", "email", "role", "createdAt"].includes(orderBy)) return sendError(res, "Invalid sort field", 400);

    const where = {
      organisationId,
      ...(role ? { role: role as "RESIDENT" | "STAFF" | "TECHNICIAN" | "ORG_ADMIN" } : {}),
      ...(search ? { OR: [
        { name: { contains: search, mode: "insensitive" as const } },
        { email: { contains: search, mode: "insensitive" as const } },
      ] } : {}),
    };
    const [total, users] = await prisma.$transaction([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: { id: true, name: true, email: true, role: true, unitId: true, createdAt: true },
        orderBy: { [orderBy]: direction },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return sendSuccess(res, { users: users.map((user) => ({ ...user, status: "Active" })), pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (err) { next(err); }
}

export async function getOrganisationUser(req: Request, res: Response, next: NextFunction) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    const user = await prisma.user.findFirst({
      where: { id, organisationId: req.user!.organisationId },
      select: { id: true, name: true, email: true, role: true, unitId: true, createdAt: true },
    });
    if (!user) return sendError(res, "User not found", 404);
    return sendSuccess(res, { user: { ...user, status: "Active" } });
  } catch (err) { next(err); }
}

export async function listInvitations(req: Request, res: Response, next: NextFunction) {
  try {
    const organisationId = req.user!.organisationId;
    const page = pageValue(req.query.page, 1, 100000);
    const pageSize = pageValue(req.query.pageSize, 20, 100);
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const status = typeof req.query.status === "string" ? req.query.status.toUpperCase() : undefined;
    if (status && !["PENDING", "ACCEPTED", "EXPIRED", "REVOKED"].includes(status)) return sendError(res, "Invalid invitation status", 400);
    const now = new Date();
    const statusWhere = status === "PENDING" ? { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }
      : status === "ACCEPTED" ? { acceptedAt: { not: null } }
      : status === "EXPIRED" ? { acceptedAt: null, revokedAt: null, expiresAt: { lte: now } }
      : status === "REVOKED" ? { revokedAt: { not: null } } : {};
    const where = { organisationId, ...statusWhere, ...(search ? { email: { contains: search, mode: "insensitive" as const } } : {}) };
    const [total, invitations] = await prisma.$transaction([
      prisma.userInvitation.count({ where }),
      prisma.userInvitation.findMany({
        where,
        select: { id: true, email: true, role: true, createdAt: true, expiresAt: true, acceptedAt: true, revokedAt: true, createdBy: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize,
      }),
    ]);
    return sendSuccess(res, { invitations: invitations.map((invite) => ({ ...invite, status: invite.acceptedAt ? "Accepted" : invite.revokedAt ? "Revoked" : invite.expiresAt <= now ? "Expired" : "Pending" })), pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (err) { next(err); }
}

export async function revokeInvitation(req: Request, res: Response, next: NextFunction) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    const result = await prisma.userInvitation.updateMany({
      where: { id, organisationId: req.user!.organisationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { revokedAt: new Date() },
    });
    if (result.count !== 1) return sendError(res, "Pending invitation not found", 404);
    return sendSuccess(res, { revoked: true }, "Invitation revoked");
  } catch (err) { next(err); }
}
