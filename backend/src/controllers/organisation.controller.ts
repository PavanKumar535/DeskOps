import { Request, Response, NextFunction } from "express";
import { sendSuccess, sendError } from "../utils/apiResponse";
import * as organisationService from "../services/organisation.service";
import { UpdateOrganisationInput } from "../schemas/organisation.schema";

export async function getOrganisation(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.tenantId) {
      return sendError(res, "Tenant context missing or invalid", 403);
    }

    const organisation = await organisationService.getOrganisationById(req.tenantId);
    return sendSuccess(res, { organisation });
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

export async function updateOrganisation(
  req: Request<{}, {}, UpdateOrganisationInput>,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const organisation = await organisationService.updateOrganisation(
      req.tenantId,
      req.user.id,
      req.body
    );

    return sendSuccess(res, { organisation }, "Organisation profile updated successfully");
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}
