
import { Router } from "express";
import { inboundEmailController } from "../controllers/inbound-email.controller";

const router = Router();

router.post("/", inboundEmailController);

export default router;
