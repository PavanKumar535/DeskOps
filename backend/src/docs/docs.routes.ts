import { Router } from "express";
import helmet from "helmet";
import openapiSpec from "./openapi.json";

const router = Router();

// Route-scoped Content Security Policy for Swagger UI assets on /docs
const swaggerCsp = helmet.contentSecurityPolicy({
  directives: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "'unsafe-inline'", "https://unpkg.com"],
    styleSrc: ["'self'", "'unsafe-inline'", "https://unpkg.com"],
    imgSrc: ["'self'", "data:", "https://unpkg.com"],
  },
});

// Serve the raw OpenAPI JSON specification
router.get("/openapi.json", (req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.json(openapiSpec);
});

router.get("/docs/json", (req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.json(openapiSpec);
});

// Serve interactive Swagger UI documentation using CDN with scoped CSP
router.get("/docs", swaggerCsp, (req, res) => {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>DeskOps API Documentation</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui.css" />
  <link rel="icon" type="image/png" href="https://unpkg.com/swagger-ui-dist@5.11.0/favicon-32x32.png" sizes="32x32" />
  <style>
    html { box-sizing: border-box; overflow: -moz-scrollbars-vertical; overflow-y: scroll; }
    *, *:before, *:after { box-sizing: inherit; }
    body { margin: 0; background: #fafafa; font-family: sans-serif; }
    .topbar { display: none; }
    .deskops-header {
      background: #0f172a;
      color: #ffffff;
      padding: 16px 32px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .deskops-header h1 {
      margin: 0;
      font-size: 20px;
      font-weight: 600;
      letter-spacing: -0.5px;
    }
    .deskops-header .badge {
      background: #2563eb;
      color: white;
      font-size: 12px;
      padding: 4px 8px;
      border-radius: 4px;
      font-weight: 500;
    }
  </style>
</head>
<body>
  <div class="deskops-header">
    <h1>DeskOps API Documentation</h1>
    <span class="badge">v1.0.0</span>
  </div>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-bundle.js" charset="UTF-8"></script>
  <script src="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-standalone-preset.js" charset="UTF-8"></script>
  <script>
    window.onload = function() {
      window.ui = SwaggerUIBundle({
        spec: ${JSON.stringify(openapiSpec)},
        dom_id: '#swagger-ui',
        deepLinking: true,
        presets: [
          SwaggerUIBundle.presets.apis,
          SwaggerUIStandalonePreset
        ],
        plugins: [
          SwaggerUIBundle.plugins.DownloadUrl
        ],
        layout: "StandaloneLayout"
      });
    };
  </script>
</body>
</html>`;

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(html);
});

export default router;
