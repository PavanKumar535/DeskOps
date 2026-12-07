import { Router } from "express";
import { login, logout, getCurrentUser, createInvitation, register } from "../controllers/auth.controller";
import { requireAuth, requireOrganisationAdmin } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import { createInvitationSchema, loginSchema, registrationSchema } from "../schemas/auth.schema";
import { rateLimit } from "../middleware/rateLimit";

const router = Router();

router.post("/login", rateLimit("auth-login", 30, 15 * 60 * 1000), validateBody(loginSchema), login);
router.post("/register", rateLimit("auth-register", 5, 15 * 60 * 1000), validateBody(registrationSchema), register);
router.post(
  "/invitations",
  requireAuth,
  requireOrganisationAdmin,
  rateLimit("auth-invitation", 30, 15 * 60 * 1000),
  validateBody(createInvitationSchema),
  createInvitation
);
router.post("/logout", requireAuth, logout);
router.get("/me", requireAuth, getCurrentUser);

export default router;
