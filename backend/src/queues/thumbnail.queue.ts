import { Queue } from "bullmq";
import IORedis from "ioredis";

const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
const isTestEnv = process.env.NODE_ENV === "test";

let lastRedisErrorLog = 0;

const connection = new IORedis(redisUrl, {
  maxRetriesPerRequest: null,
  lazyConnect: true,
  enableOfflineQueue: false,
  retryStrategy(times) {
    // Back off gently when Redis is not running locally; cap delay at 30s
    if (isTestEnv || !process.env.REDIS_URL) {
      return Math.min(times * 2000, 30000);
    }
    return Math.min(times * 500, 10000);
  },
});

connection.on("error", (err: Error) => {
  // Prevent unhandled EventEmitter errors and avoid stderr spam when Redis is optional
  const now = Date.now();
  if (!isTestEnv && now - lastRedisErrorLog > 30000) {
    lastRedisErrorLog = now;
    console.warn(`Redis connection unavailable (${redisUrl}): ${err.message}`);
  }
});

export const thumbnailQueue = new Queue("attachment-thumbnails", {
  connection,
});

export async function closeThumbnailQueue(): Promise<void> {
  try {
    await thumbnailQueue.close();
  } finally {
    if (connection.status !== "end") connection.disconnect();
  }
}

thumbnailQueue.on("error", (err: Error) => {
  if (!isTestEnv) {
    const now = Date.now();
    if (now - lastRedisErrorLog > 30000) {
      lastRedisErrorLog = now;
      console.warn(`Thumbnail queue notice: ${err.message}`);
    }
  }
});

if (!isTestEnv) {
  console.log("Thumbnail queue initialized");
}
