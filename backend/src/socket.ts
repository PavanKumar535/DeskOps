
import { Server } from "socket.io";
import type { Server as HttpServer } from "http";
import { verifyToken } from "./utils/jwt";
import type { AuthenticatedUser } from "./types/express";
import prisma from "./lib/prisma";

let io: Server | null = null;

function getAllowedOrigins(): string[] | "*" {
  const configured = process.env.CORS_ORIGIN || "*";

  if (configured === "*") return "*";

  return configured
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""));
}

export function initializeSocket(httpServer: HttpServer): Server {
  const allowedOrigins = getAllowedOrigins();

  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin || allowedOrigins === "*") {
          return callback(null, true);
        }

        const allowed = allowedOrigins.some((item) => {
          const normalized = item.startsWith("http")
            ? item
            : `https://${item}`;

          return origin === item || origin === normalized;
        });

        if (allowed) return callback(null, true);

        return callback(new Error("Socket CORS origin blocked"));
      },
      credentials: true,
    },
  });

  // Authenticate every socket connection using the existing JWT.
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;

      if (typeof token !== "string" || !token.trim()) {
        return next(new Error("Authentication required"));
      }

      const decoded = verifyToken(token) as AuthenticatedUser;

      if (!decoded.id || !decoded.organisationId || !decoded.role) {
        return next(new Error("Invalid user token"));
      }

      const user = await prisma.user.findUnique({
        where: {
          id_organisationId: {
            id: decoded.id,
            organisationId: decoded.organisationId,
          },
        },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          organisationId: true,
          unitId: true,
          tokenVersion: true,
        },
      });

      if (!user || user.tokenVersion !== (decoded.tokenVersion ?? 0)) {
        return next(new Error("Invalid or revoked authentication token"));
      }

      socket.data.user = user;
      next();
    } catch {
      next(new Error("Invalid or expired authentication token"));
    }
  });

  io.on("connection", (socket) => {
    const user = socket.data.user as AuthenticatedUser;

    // Every authenticated user joins only their own organisation room.
    socket.join(`organisation:${user.organisationId}`);
    socket.join(`user:${user.organisationId}:${user.id}`);

    // Residents never join the staff-only room.
    if (user.role !== "RESIDENT") {
      socket.join(`organisation:${user.organisationId}:staff`);
    }

    socket.emit("socket:ready", {
      connected: true,
    });
  });

  return io;
}

type TicketChangeAction =
  | "created"
  | "triaged"
  | "assigned"
  | "status_updated"
  | "resolved"
  | "closed"
  | "reopened"
  | "merged"
  | "comment_added"
  | "sla_warning"
  | "sla_escalated"
  | "sla_updated"
  | "on_call_paged";

export function emitTicketChanged(
  organisationId: string,
  ticketId: string,
  action: TicketChangeAction,
  audience: "organisation" | "staff" = "organisation",
): void {
  if (!io) return;

  const room =
    audience === "staff"
      ? `organisation:${organisationId}:staff`
      : `organisation:${organisationId}`;

  // Never broadcast ticket descriptions, comment text, or private data.
  io.to(room).emit("ticket:changed", {
    ticketId,
    action,
    updatedAt: new Date().toISOString(),
  });
}

export function disconnectUserSockets(organisationId: string, userId: string): void {
  io?.in(`user:${organisationId}:${userId}`).disconnectSockets(true);
}
