import { Router } from "express";
import prisma from "../lib/prisma";
import { checkRedisHealth, isWorkerModeEnabled } from "../lib/redis";
import { getSlaWorkerStatus } from "../workers/sla.worker";
import { sendSuccess, sendError } from "../utils/apiResponse";

const router = Router();

// Liveness probe
router.get("/health", (req, res) => {
  return sendSuccess(res, { timestamp: new Date().toISOString() }, "DeskOps API is running");
});

// Readiness probe
router.get("/ready", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return sendSuccess(res, { ready: true }, "DeskOps API is ready to accept traffic");
  } catch (error: any) {
    return sendError(res, "DeskOps API is not ready: database unreachable", 503);
  }
});

// Database connectivity check
router.get("/health/db", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return sendSuccess(res, { connected: true }, "PostgreSQL database connected successfully");
  } catch (error: any) {
    console.error("[Health/DB] Database connectivity check failed:", error?.message || "Unknown error");
    return sendError(res, "Database connection failed", 500);
  }
});

// Redis & BullMQ worker readiness check
router.get("/health/worker", async (req, res) => {
  const workerEnabled = isWorkerModeEnabled();
  const redis = await checkRedisHealth();
  const slaWorker = getSlaWorkerStatus();

  const payload = {
    workerModeEnabled: workerEnabled,
    redis,
    slaWorker,
  };

  if (workerEnabled && !redis.connected) {
    return res.status(503).json({
      status: "error",
      message: "Worker Redis connection unavailable",
      data: payload,
    });
  }

  return sendSuccess(
    res,
    payload,
    redis.connected
      ? "Redis and BullMQ worker infrastructure healthy"
      : "API running without Redis worker mode"
  );
});

export default router;
