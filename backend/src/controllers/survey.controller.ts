import { Request, Response, NextFunction } from "express";
import { sendError, sendSuccess } from "../utils/apiResponse";
import * as surveyService from "../services/survey.service";

function getParam(req: Request, key: string): string {
  const val = req.params[key];
  return Array.isArray(val) ? val[0] : val;
}

export async function getPublicSurveyController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const token = getParam(req, "token");
    const survey = await surveyService.getSurveyByToken(token);
    return sendSuccess(res, { survey });
  } catch (err: any) {
    if (err.statusCode) return sendError(res, err.message, err.statusCode);
    next(err);
  }
}

export async function submitPublicSurveyController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const token = getParam(req, "token");
    const parsed = surveyService.submitSurveySchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(
        res,
        parsed.error.issues[0]?.message || "Invalid survey submission",
        400
      );
    }

    const survey = await surveyService.submitSurveyByToken(token, parsed.data);
    return sendSuccess(res, { survey }, "Thank you for your feedback");
  } catch (err: any) {
    if (err.statusCode) return sendError(res, err.message, err.statusCode);
    next(err);
  }
}

export async function getTicketSurveyController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user || !req.tenantId) {
      return sendError(res, "Authentication required", 401);
    }
    const ticketId = getParam(req, "id");
    const survey = await surveyService.getTicketSurveyStatus(
      ticketId,
      req.tenantId,
      req.user
    );
    return sendSuccess(res, { survey });
  } catch (err: any) {
    if (err.statusCode) return sendError(res, err.message, err.statusCode);
    next(err);
  }
}
