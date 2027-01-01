import { NextFunction, Request, Response } from "express";
import IORedis from "ioredis";
import { sendError } from "../utils/apiResponse";

const windows = new Map<string, { startedAt: number; count: number }>();
const redis = new IORedis(process.env.REDIS_URL || "redis://localhost:6379", {
  lazyConnect: true,
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  connectTimeout: 1000,
  retryStrategy: (attempt) => attempt > 1 ? null : 100,
});
redis.on("error", () => undefined);

let redisConnect: Promise<void> | null = null;

async function incrementSharedWindow(key: string, windowMs: number) {
  if (redis.status !== "ready") {
    if (!redisConnect) {
      redisConnect = redis.connect().then(() => undefined).finally(() => {
        redisConnect = null;
      });
    }
    await redisConnect;
  }
  const result = await redis.eval(
    "local count = redis.call('INCR', KEYS[1]); if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]); end; return {count, redis.call('PTTL', KEYS[1])}",
    1,
    `deskops:rate-limit:${key}`,
    String(windowMs)
  ) as [number, number];
  return { count: Number(result[0]), ttl: Number(result[1]) };
}

function incrementLocalWindow(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  let current = windows.get(key);
  if (!current || now - current.startedAt >= windowMs) {
    current = { startedAt: now, count: 0 };
    windows.set(key, current);
  }
  if (windows.size > 5000) {
    for (const [entryKey, entry] of windows) {
      if (now - entry.startedAt >= windowMs) windows.delete(entryKey);
    }
  }
  current.count += 1;
  return {
    count: current.count,
    ttl: Math.max(0, windowMs - (now - current.startedAt)),
    limited: current.count > limit,
  };
}

export function rateLimit(bucket: string, limit: number, windowMs: number) {
  return async (req: Request, res: Response, next: NextFunction) => {
    // API tests exercise repeated auth flows and must not share a process-wide
    // or Redis-backed production rate-limit window between test cases.
    if (process.env.NODE_ENV === "test") return next();
    const key = `${bucket}:${req.ip || req.socket.remoteAddress || "unknown"}`;
    let count: number;
    let ttl: number;
    try {
      ({ count, ttl } = await incrementSharedWindow(key, windowMs));
    } catch {
      const local = incrementLocalWindow(key, limit, windowMs);
      count = local.count;
      ttl = local.ttl;
    }

    if (count > limit) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil(ttl / 1000))));
      return sendError(res, "Too many requests. Please try again later.", 429);
    }
    return next();
  };
}

/** Closes the shared Redis client during API server shutdown. */
export function closeRateLimitConnection(): void {
  if (redis.status !== "end") redis.disconnect();
}
