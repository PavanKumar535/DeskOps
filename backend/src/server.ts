import { createServer } from "http";
import app from "./app";
import { initializeSocket } from "./socket";

// Start embedded thumbnail worker only when Redis is explicitly configured or worker mode is enabled
if (process.env.REDIS_URL || process.env.ENABLE_WORKER === "true") {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("./workers/thumbnail.worker");
}

const PORT = process.env.PORT || 5000;

const httpServer = createServer(app);

initializeSocket(httpServer);

httpServer.listen(PORT, () => {
  console.log(`DeskOps server running on port ${PORT}`);
  console.log("Socket.io server initialized");
});
