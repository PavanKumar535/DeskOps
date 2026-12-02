import { createServer } from "http";
import app from "./app";
import "./workers/thumbnail.worker";
import { initializeSocket } from "./socket";

const PORT = process.env.PORT || 5000;

const httpServer = createServer(app);

initializeSocket(httpServer);

httpServer.listen(PORT, () => {
  console.log(`DeskOps server running on port ${PORT}`);
  console.log("Socket.io server initialized");
});
