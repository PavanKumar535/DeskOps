import { Request, Response, NextFunction } from "express";
import { UserRole } from "../generated/prisma/enums";
import { sendError, sendSuccess } from "../utils/apiResponse";
import * as routingService from "../services/routing.service";

export async function listRoutingRulesController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }
    if (req.user.role !== UserRole.ORG_ADMIN && req.user.role !== UserRole.STAFF) {
      return sendError(res, "Forbidden: Insufficient permissions to view routing rules", 403);
    }
    const rules = await routingService.listRoutingRules(req.tenantId);
    return sendSuccess(res, { rules });
  } catch (err: any) {
    if (err.statusCode) return sendError(res, err.message, err.statusCode);
    next(err);
  }
}

export async function createRoutingRuleController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }
    const rule = await routingService.createRoutingRule(
      req.tenantId,
      req.user.id,
      req.body
    );
    return sendSuccess(res, { rule }, "Routing rule created successfully", 201);
  } catch (err: any) {
    if (err.statusCode) return sendError(res, err.message, err.statusCode);
    next(err);
  }
}

export async function updateRoutingRuleController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const rule = await routingService.updateRoutingRule(
      id,
      req.tenantId,
      req.user.id,
      req.body
    );
    return sendSuccess(res, { rule }, "Routing rule updated successfully");
  } catch (err: any) {
    if (err.statusCode) return sendError(res, err.message, err.statusCode);
    next(err);
  }
}

export async function deleteRoutingRuleController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const result = await routingService.deleteRoutingRule(
      id,
      req.tenantId,
      req.user.id
    );
    return sendSuccess(res, result, "Routing rule deleted successfully");
  } catch (err: any) {
    if (err.statusCode) return sendError(res, err.message, err.statusCode);
    next(err);
  }
}

export async function dryRunRoutingRulesController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }
    if (req.user.role !== UserRole.ORG_ADMIN && req.user.role !== UserRole.STAFF) {
      return sendError(res, "Forbidden: Insufficient permissions to run routing dry-run", 403);
    }
    const result = await routingService.dryRunRoutingRules(req.tenantId, req.body);
    return sendSuccess(res, result, "Routing dry-run evaluated");
  } catch (err: any) {
    if (err.statusCode) return sendError(res, err.message, err.statusCode);
    next(err);
  }
}
