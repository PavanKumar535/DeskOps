import IORedis, { RedisOptions } from "ioredis";

const DEFAULT_REDIS_URL = "redis://localhost:6379";

let lastRedisErrorLog = 0;

export function getRedisUrl(): string {
  return process.env.REDIS_URL?.trim() || DEFAULT_REDIS_URL;
}

export function isRedisConfigured(): boolean {
  return Boolean(process.env.REDIS_URL && process.env.REDIS_URL.trim().length > 0);
}

export function isWorkerModeEnabled(): boolean {
  return isRedisConfigured() || process.env.ENABLE_WORKER === "true";
}

function logRedisErrorThrottled(context: string, url: string, err: Error): void {
  const isTestEnv = process.env.NODE_ENV === "test";
  const now = Date.now();
  if (!isTestEnv && now - lastRedisErrorLog > 30000) {
    lastRedisErrorLog = now;
    console.warn(`[Redis] ${context} unavailable (${url}): ${err.message}`);
  }
}

export function createRedisConnection(
  role: "queue" | "worker" | "health",
  overrides: Partial<RedisOptions> = {}
): IORedis {
  const redisUrl = getRedisUrl();
  const isTestEnv = process.env.NODE_ENV === "test";

  const baseOptions: RedisOptions = {
    maxRetriesPerRequest: null,
    ...(role === "worker"
      ? {
          retryStrategy(times: number) {
            return Math.min(times * 1000, 30000);
          },
        }
      : {
          lazyConnect: true,
          enableOfflineQueue: false,
          retryStrategy(times: number) {
            if (isTestEnv || !isRedisConfigured()) {
              return Math.min(times * 2000, 30000);
            }
            return Math.min(times * 500, 10000);
          },
        }),
    ...overrides,
  };

  const client = new IORedis(redisUrl, baseOptions);

  client.on("error", (err: Error) => {
    logRedisErrorThrottled(role, redisUrl, err);
  });

  return client;
}

export interface RedisHealthResult {
  configured: boolean;
  connected: boolean;
  message: string;
}

export async function checkRedisHealth(timeoutMs = 1500): Promise<RedisHealthResult> {
  const configured = isRedisConfigured();
  if (!configured && process.env.ENABLE_WORKER !== "true") {
    return {
      configured: false,
      connected: false,
      message: "REDIS_URL is not configured",
    };
  }

  const client = createRedisConnection("health", {
    connectTimeout: timeoutMs,
    retryStrategy: () => null,
  });

  try {
    await Promise.race([
      (async () => {
        await client.connect();
        await client.ping();
      })(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Redis health check timed out")), timeoutMs)
      ),
    ]);

    return {
      configured,
      connected: true,
      message: "Redis connected",
    };
  } catch (err: any) {
    return {
      configured,
      connected: false,
      message: err?.message || "Redis connection failed",
    };
  } finally {
    try {
      client.disconnect();
    } catch {
      // Ignore cleanup errors
    }
  }
}
