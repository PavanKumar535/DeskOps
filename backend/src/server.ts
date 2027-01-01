import { createServer } from "http";
import app from "./app";
import { initializeSocket } from "./socket";
import prisma from "./lib/prisma";
import { isWorkerModeEnabled } from "./lib/redis";
import { closeSlaQueue } from "./queues/sla.queue";
import { closeThumbnailQueue } from "./queues/thumbnail.queue";
import { closeRateLimitConnection } from "./middleware/rateLimit";
import { startSlaWorker, stopSlaWorker } from "./workers/sla.worker";

let stopThumbnailWorker: (() => Promise<void>) | null = null;

// Start embedded BullMQ workers only when Redis is configured or worker mode is enabled
if (isWorkerModeEnabled()) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  stopThumbnailWorker = require("./workers/thumbnail.worker").stopThumbnailWorker;
  startSlaWorker();
}

const PORT = process.env.PORT || 5000;

const httpServer = createServer(app);

const io = initializeSocket(httpServer);

httpServer.listen(PORT, () => {
  console.log(`DeskOps server running on port ${PORT}`);
  console.log("Socket.io server initialized");
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down DeskOps server gracefully...`);

  // Socket.IO owns closing the attached HTTP server. Calling httpServer.close()
  // separately races that close and can leave shutdown waiting on competing callbacks.
  await new Promise<void>((resolve) => io.close(() => resolve()));

  await Promise.allSettled([
    stopSlaWorker(),
    stopThumbnailWorker?.() ?? Promise.resolve(),
    closeSlaQueue(),
    closeThumbnailQueue(),
    closeRateLimitConnection(),
    prisma.$disconnect(),
  ]);

  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
