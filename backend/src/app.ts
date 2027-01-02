import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";

import healthRoutes from "./routes/health.routes";
import authRoutes from "./routes/auth.routes";
import tenantRoutes from "./routes/tenant.routes";
import docsRoutes from "./docs/docs.routes";
import { errorHandler } from "./middleware/errorHandler";
import { sendError } from "./utils/apiResponse";
import inboundEmailRoutes from "./routes/inbound-email.routes";
import surveyRoutes from "./routes/survey.routes";

const app = express();

// Security headers - default strict Helmet for all application routes
app.use(helmet());

// CORS configuration
const corsOrigin = (process.env.CORS_ORIGIN || "*").trim();
const isWildcardCors = corsOrigin === "*";
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || isWildcardCors) {
        if (isWildcardCors && process.env.NODE_ENV === "production") {
          return callback(null, false);
        }
        return callback(null, true);
      }
      const allowedList = corsOrigin.split(",").map((o) => o.trim().replace(/\/$/, ""));
      const isAllowed = allowedList.some((allowed) => {
        const withProtocol = allowed.startsWith("http") ? allowed : `https://${allowed}`;
        return origin === allowed || origin === withProtocol;
      });
      if (isAllowed) return callback(null, true);
      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: !isWildcardCors,
  })
);

// Request logging (suppress in tests)
if (process.env.NODE_ENV !== "test") {
  app.use(morgan("dev"));
}

// Body parser
app.use(express.json());

// Top-level health checks and API documentation
app.use(healthRoutes);
app.use(docsRoutes);

// Versioned API routes
app.use("/api/v1/webhooks/inbound-email", inboundEmailRoutes);
app.use("/api/v1/surveys", surveyRoutes);
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1", tenantRoutes);

// Catch 404 for undefined routes
app.use((req, res) => {
  return sendError(res, `Route not found: ${req.method} ${req.path}`, 404);
});

// Centralized error handler
app.use(errorHandler);

export default app;
