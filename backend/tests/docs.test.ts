import { describe, it, expect } from "vitest";
import request from "supertest";
import app from "../src/app";

describe("OpenAPI Documentation Endpoints", () => {
  it("GET /docs should return 200 and Swagger UI HTML", async () => {
    const res = await request(app).get("/docs");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.text).toContain("DeskOps API Documentation");
    expect(res.text).toContain("swagger-ui");
  });

  it("GET /openapi.json should return 200 and valid OpenAPI 3.0 spec", async () => {
    const res = await request(app).get("/openapi.json");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.body.openapi).toBe("3.0.3");
    expect(res.body.info.title).toBe("DeskOps Service Desk API");
    expect(res.body.info.version).toBe("2.0.0");
    expect(res.body.paths).toHaveProperty("/api/v1/tickets");
    expect(res.body.paths).toHaveProperty("/api/v1/tickets/{id}/merge");

    const getTicketsParams = res.body.paths["/api/v1/tickets"].get.parameters.map(
      (p: { name: string }) => p.name
    );
    expect(getTicketsParams).toEqual([
      "limit",
      "cursor",
      "status",
      "priority",
      "search",
      "sortOrder",
    ]);
    expect(res.body.components.schemas).toHaveProperty("TicketPagination");
    expect(res.body.components.schemas).toHaveProperty("TicketListResponse");
    expect(res.body.components.schemas).toHaveProperty("ErrorResponse");
    expect(res.body.components.securitySchemes).toHaveProperty("bearerAuth");
  });

  it("GET /docs/json should return OpenAPI JSON as alternative path", async () => {
    const res = await request(app).get("/docs/json");
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe("3.0.3");
  });
});
