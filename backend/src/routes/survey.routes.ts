import { Router } from "express";
import { rateLimit } from "../middleware/rateLimit";
import {
  getPublicSurveyController,
  submitPublicSurveyController,
} from "../controllers/survey.controller";

const router = Router();

router.get("/:token", rateLimit("survey-read", 60, 15 * 60 * 1000), getPublicSurveyController);
router.post("/:token", rateLimit("survey-submit", 30, 15 * 60 * 1000), submitPublicSurveyController);

export default router;
