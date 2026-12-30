import { Request, Response, NextFunction } from "express";
import { sendSuccess, sendError } from "../utils/apiResponse";
import * as assignmentService from "../services/assignment.service";

function getParam(req: Request, key: string): string {
  const value = req.params[key];
  return Array.isArray(value) ? value[0] : value;
}

export async function createTeamController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const team = await assignmentService.createTeam(
      req.tenantId,
      req.user,
      req.body
    );

    return sendSuccess(res, { team }, "Team created successfully", 201);
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

export async function listTeamsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const teams = await assignmentService.listTeams(req.tenantId, req.user);
    return sendSuccess(res, { teams });
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

export async function getTeamByIdController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const team = await assignmentService.getTeamById(
      getParam(req, "id"),
      req.tenantId,
      req.user
    );
    return sendSuccess(res, { team });
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

export async function addTeamMemberController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const member = await assignmentService.addTeamMember(
      getParam(req, "id"),
      req.tenantId,
      req.body.technicianId,
      req.user
    );

    return sendSuccess(res, { member }, "Team member added successfully", 201);
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

export async function updateTeamMemberStatusController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const member = await assignmentService.updateTeamMemberStatus(
      getParam(req, "id"),
      getParam(req, "technicianId"),
      req.tenantId,
      req.body.isActive,
      req.user
    );

    return sendSuccess(res, { member }, "Team member updated successfully");
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}

export async function updateTechnicianAvailabilityController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }

    const technician = await assignmentService.updateTechnicianAvailability(
      getParam(req, "id"),
      req.tenantId,
      req.body,
      req.user
    );

    return sendSuccess(
      res,
      { technician },
      "Technician availability updated successfully"
    );
  } catch (err: any) {
    if (err.statusCode) {
      return sendError(res, err.message, err.statusCode);
    }
    next(err);
  }
}
