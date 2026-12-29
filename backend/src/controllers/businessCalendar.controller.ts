import { Request, Response, NextFunction } from "express";
import prisma from "../lib/prisma";
import { sendError, sendSuccess } from "../utils/apiResponse";

function errorStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  const code = (error as { code?: string }).code;
  if (code === "P2002") return 409;
  if (code === "P2025") return 404;
  return null;
}

function propertyId(req: Request): string {
  return Array.isArray(req.params.propertyId) ? req.params.propertyId[0] : req.params.propertyId;
}

function itemId(req: Request): string {
  return Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
}

async function ownedProperty(id: string, organisationId: string) {
  return prisma.property.findFirst({ where: { id, organisationId } });
}

async function hasConflictingShutdown(
  propertyId: string,
  organisationId: string,
  candidate: { dayOfWeek: number; startMinute: number; endMinute: number },
  excludeId?: string,
) {
  const existing = await prisma.shutdownWindow.findMany({
    where: { propertyId, organisationId, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { dayOfWeek: true, startMinute: true, endMinute: true },
  });
  const start = candidate.dayOfWeek * 1440 + candidate.startMinute;
  const end = candidate.dayOfWeek * 1440 + candidate.endMinute + (candidate.endMinute <= candidate.startMinute ? 1440 : 0);
  return existing.some((window) => {
    const otherStart = window.dayOfWeek * 1440 + window.startMinute;
    const otherEnd = window.dayOfWeek * 1440 + window.endMinute + (window.endMinute <= window.startMinute ? 1440 : 0);
    return [-10080, 0, 10080].some((shift) => start < otherEnd + shift && otherStart + shift < end);
  });
}

export async function getBusinessCalendar(req: Request, res: Response, next: NextFunction) {
  try {
    const properties = await prisma.property.findMany({
      where: { organisationId: req.tenantId },
      orderBy: { name: "asc" },
      include: {
        shutdownWindows: { orderBy: [{ dayOfWeek: "asc" }, { startMinute: "asc" }] },
      },
    });
    const holidays = await prisma.holiday.findMany({
      where: { organisationId: req.tenantId },
      orderBy: { date: "asc" },
    });
    return sendSuccess(res, { properties, holidays });
  } catch (error) { next(error); }
}

export async function updateBusinessHours(req: Request, res: Response, next: NextFunction) {
  try {
    const id = propertyId(req);
    if (!(await ownedProperty(id, req.tenantId!))) return sendError(res, "Property not found in organisation", 404);
    const property = await prisma.property.update({
      where: { id_organisationId: { id, organisationId: req.tenantId! } },
      data: req.body,
    });
    return sendSuccess(res, { property }, "Business hours saved");
  } catch (error) { const status = errorStatus(error); if (status) return sendError(res, "Could not update business hours", status); next(error); }
}

export async function createHoliday(req: Request, res: Response, next: NextFunction) {
  try {
    const holiday = await prisma.holiday.create({
      data: { organisationId: req.tenantId!, name: req.body.name, date: new Date(`${req.body.date}T00:00:00.000Z`) },
    });
    return sendSuccess(res, { holiday }, "Holiday created", 201);
  } catch (error) { const status = errorStatus(error); if (status) return sendError(res, status === 409 ? "A holiday already exists on this date" : "Holiday could not be created", status); next(error); }
}

export async function updateHoliday(req: Request, res: Response, next: NextFunction) {
  try {
    const id = itemId(req);
    const result = await prisma.holiday.updateMany({
      where: { id, organisationId: req.tenantId },
      data: { name: req.body.name, date: new Date(`${req.body.date}T00:00:00.000Z`) },
    });
    if (!result.count) return sendError(res, "Holiday not found", 404);
    const holiday = await prisma.holiday.findFirst({ where: { id, organisationId: req.tenantId } });
    return sendSuccess(res, { holiday }, "Holiday updated");
  } catch (error) { const status = errorStatus(error); if (status) return sendError(res, "A holiday already exists on this date", status); next(error); }
}

export async function deleteHoliday(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await prisma.holiday.deleteMany({ where: { id: itemId(req), organisationId: req.tenantId } });
    if (!result.count) return sendError(res, "Holiday not found", 404);
    return sendSuccess(res, { deleted: true }, "Holiday deleted");
  } catch (error) { next(error); }
}

export async function createShutdown(req: Request, res: Response, next: NextFunction) {
  try {
    const id = propertyId(req);
    if (!(await ownedProperty(id, req.tenantId!))) return sendError(res, "Property not found in organisation", 404);
    if (await hasConflictingShutdown(id, req.tenantId!, req.body)) return sendError(res, "This shutdown overlaps another schedule for the property", 409);
    const shutdownWindow = await prisma.shutdownWindow.create({
      data: { ...req.body, propertyId: id, organisationId: req.tenantId! },
    });
    return sendSuccess(res, { shutdownWindow }, "Shutdown schedule created", 201);
  } catch (error) { next(error); }
}

export async function updateShutdown(req: Request, res: Response, next: NextFunction) {
  try {
    const id = itemId(req);
    const current = await prisma.shutdownWindow.findFirst({ where: { id, organisationId: req.tenantId } });
    if (!current) return sendError(res, "Shutdown schedule not found", 404);
    if (await hasConflictingShutdown(current.propertyId, req.tenantId!, req.body, id)) return sendError(res, "This shutdown overlaps another schedule for the property", 409);
    const result = await prisma.shutdownWindow.updateMany({
      where: { id, organisationId: req.tenantId },
      data: req.body,
    });
    if (!result.count) return sendError(res, "Shutdown schedule not found", 404);
    const shutdownWindow = await prisma.shutdownWindow.findFirst({ where: { id, organisationId: req.tenantId } });
    return sendSuccess(res, { shutdownWindow }, "Shutdown schedule updated");
  } catch (error) { next(error); }
}

export async function deleteShutdown(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await prisma.shutdownWindow.deleteMany({ where: { id: itemId(req), organisationId: req.tenantId } });
    if (!result.count) return sendError(res, "Shutdown schedule not found", 404);
    return sendSuccess(res, { deleted: true }, "Shutdown schedule deleted");
  } catch (error) { next(error); }
}
