import { createServer } from "http";
import app from "./app";
import { initializeSocket } from "./socket";
import prisma from "./lib/prisma";
import { isWorkerModeEnabled } from "./lib/redis";
import { closeSlaQueue } from "./queues/sla.queue";
import { startSlaWorker, stopSlaWorker } from "./workers/sla.worker";

// Start embedded BullMQ workers only when Redis is configured or worker mode is enabled
if (isWorkerModeEnabled()) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("./workers/thumbnail.worker");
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

  await Promise.allSettled([
    stopSlaWorker(),
    closeSlaQueue(),
    new Promise<void>((resolve) => {
      io.close(() => resolve());
    }),
    new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    }),
    prisma.$disconnect(),
  ]);

  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
