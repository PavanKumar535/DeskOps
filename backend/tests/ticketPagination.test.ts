import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../src/app";
import prisma from "../src/lib/prisma";
import { seedDatabase } from "../src/scripts/seed";
import { TicketPriority, TicketStatus } from "../src/generated/prisma/enums";
import { encodeTicketCursor } from "../src/services/ticket.service";

describe("GET /api/v1/tickets – Cursor Pagination, Filtering & Isolation", () => {
  let orgAAdminToken: string;
  let orgAManagerToken: string;
  let orgBAdminToken: string;

  let orgAId: string;
  let orgAProp1Id: string;
  let orgAUnit1Id: string;
  let orgAAdminId: string;

  const uniqueTag = `PAGTEST-${Date.now()}`;
  const createdIds: string[] = [];

  beforeAll(async () => {
    await seedDatabase();

    const [adminARes, managerARes, adminBRes] = await Promise.all([
      request(app)
        .post("/api/v1/auth/login")
        .send({ email: "admin@acme.com", password: "Password123!" }),
      request(app)
        .post("/api/v1/auth/login")
        .send({ email: "manager@acme.com", password: "Password123!" }),
      request(app)
        .post("/api/v1/auth/login")
        .send({ email: "admin@apex.com", password: "Password123!" }),
    ]);

    orgAAdminToken = adminARes.body.data.token;
    orgAManagerToken = managerARes.body.data.token;
    orgBAdminToken = adminBRes.body.data.token;

    const orgA = await prisma.organisation.findFirstOrThrow({
      where: { name: "Acme Facilities Management" },
    });
    const prop1 = await prisma.property.findFirstOrThrow({
      where: { organisationId: orgA.id, name: "Acme Tower" },
    });
    const unit1 = await prisma.unit.findFirstOrThrow({
      where: { organisationId: orgA.id, propertyId: prop1.id },
    });
    const adminA = await prisma.user.findFirstOrThrow({
      where: { organisationId: orgA.id, email: "admin@acme.com" },
    });

    orgAId = orgA.id;
    orgAProp1Id = prop1.id;
    orgAUnit1Id = unit1.id;
    orgAAdminId = adminA.id;

    // Create 12 tickets with deterministic createdAt spacing (including 2 sharing a timestamp to test tie-breaking)
    const baseTime = Date.now() - 10 * 60 * 1000;
    for (let i = 0; i < 12; i++) {
      const offsetMs = i === 6 ? 5 * 1000 : i * 1000; // index 5 and 6 share identical timestamp
      const ticket = await prisma.ticket.create({
        data: {
          title: `${uniqueTag} Ticket #${String(i + 1).padStart(2, "0")}`,
          description: `Pagination verification ticket ${i + 1} (${uniqueTag})`,
          status: i % 3 === 0 ? TicketStatus.RESOLVED : TicketStatus.NEW,
          priority: i % 4 === 0 ? TicketPriority.URGENT : TicketPriority.MEDIUM,
          organisationId: orgAId,
          propertyId: orgAProp1Id,
          unitId: orgAUnit1Id,
          createdById: orgAAdminId,
          createdAt: new Date(baseTime + offsetMs),
        },
      });
      createdIds.push(ticket.id);
    }
  });

  afterAll(async () => {
    if (createdIds.length > 0) {
      await prisma.ticketEvent.deleteMany({ where: { ticketId: { in: createdIds } } });
      await prisma.ticket.deleteMany({ where: { id: { in: createdIds } } });
    }
    await prisma.$disconnect();
  });

  it("requires authentication", async () => {
    const res = await request(app).get("/api/v1/tickets");
    expect(res.status).toBe(401);
  });

  it("applies default page size (25) and returns pagination metadata without replyToken", async () => {
    const res = await request(app)
      .get("/api/v1/tickets")
      .set("Authorization", `Bearer ${orgAAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("success");
    expect(res.body.data.pagination.limit).toBe(25);
    expect(typeof res.body.data.pagination.hasMore).toBe("boolean");
    expect(res.body.data.tickets.length).toBeLessThanOrEqual(25);
    if (res.body.data.tickets.length > 0) {
      expect(res.body.data.tickets[0]).not.toHaveProperty("replyToken");
    }
  });

  it("supports custom page size", async () => {
    const res = await request(app)
      .get(`/api/v1/tickets?limit=5&search=${uniqueTag}`)
      .set("Authorization", `Bearer ${orgAAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.tickets).toHaveLength(5);
    expect(res.body.data.pagination.limit).toBe(5);
    expect(res.body.data.pagination.hasMore).toBe(true);
    expect(typeof res.body.data.pagination.nextCursor).toBe("string");
  });

  it("enforces maximum and valid page size bounds", async () => {
    const overMax = await request(app)
      .get("/api/v1/tickets?limit=101")
      .set("Authorization", `Bearer ${orgAAdminToken}`);
    expect(overMax.status).toBe(400);

    const zero = await request(app)
      .get("/api/v1/tickets?limit=0")
      .set("Authorization", `Bearer ${orgAAdminToken}`);
    expect(zero.status).toBe(400);

    const nonNumeric = await request(app)
      .get("/api/v1/tickets?limit=abc")
      .set("Authorization", `Bearer ${orgAAdminToken}`);
    expect(nonNumeric.status).toBe(400);

    const maxAllowed = await request(app)
      .get("/api/v1/tickets?limit=100")
      .set("Authorization", `Bearer ${orgAAdminToken}`);
    expect(maxAllowed.status).toBe(200);
    expect(maxAllowed.body.data.pagination.limit).toBe(100);
  });

  it("walks every page via cursor with zero duplicates and zero missing tickets (including timestamp ties)", async () => {
    const seenIds: string[] = [];
    let cursor: string | null = null;
    let pages = 0;

    do {
      const qs = new URLSearchParams({
        limit: "5",
        search: uniqueTag,
      });
      if (cursor) qs.set("cursor", cursor);

      const res = await request(app)
        .get(`/api/v1/tickets?${qs.toString()}`)
        .set("Authorization", `Bearer ${orgAAdminToken}`);

      expect(res.status).toBe(200);
      for (const ticket of res.body.data.tickets) {
        seenIds.push(ticket.id);
      }

      cursor = res.body.data.pagination.nextCursor;
      pages += 1;
      expect(pages).toBeLessThanOrEqual(5);
    } while (cursor);

    expect(pages).toBe(3); // 5 + 5 + 2 = 12
    expect(seenIds).toHaveLength(12);
    expect(new Set(seenIds).size).toBe(12);
    expect(new Set(seenIds)).toEqual(new Set(createdIds));
  });

  it("returns empty results cleanly when filter matches nothing", async () => {
    const res = await request(app)
      .get(`/api/v1/tickets?search=NO-SUCH-TICKET-${Date.now()}`)
      .set("Authorization", `Bearer ${orgAAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.tickets).toEqual([]);
    expect(res.body.data.pagination).toEqual({
      limit: 25,
      hasMore: false,
      nextCursor: null,
    });
  });

  it("rejects invalid pagination cursors with 400", async () => {
    const badCursors = [
      "not-base64-json",
      Buffer.from("{}", "utf8").toString("base64url"),
      Buffer.from(JSON.stringify({ createdAt: "invalid-date", id: createdIds[0] }), "utf8").toString("base64url"),
      Buffer.from(JSON.stringify({ createdAt: new Date().toISOString(), id: "not-a-uuid" }), "utf8").toString("base64url"),
    ];

    for (const bad of badCursors) {
      const res = await request(app)
        .get(`/api/v1/tickets?cursor=${encodeURIComponent(bad)}`)
        .set("Authorization", `Bearer ${orgAAdminToken}`);
      expect(res.status).toBe(400);
    }
  });

  it("supports status, priority, search filters, and asc/desc sorting", async () => {
    const filtered = await request(app)
      .get(`/api/v1/tickets?search=${uniqueTag}&status=RESOLVED&priority=URGENT&sortOrder=asc`)
      .set("Authorization", `Bearer ${orgAAdminToken}`);

    expect(filtered.status).toBe(200);
    expect(filtered.body.data.tickets.length).toBeGreaterThan(0);
    for (const ticket of filtered.body.data.tickets) {
      expect(ticket.status).toBe(TicketStatus.RESOLVED);
      expect(ticket.priority).toBe(TicketPriority.URGENT);
      expect(ticket.title).toContain(uniqueTag);
    }

    const asc = await request(app)
      .get(`/api/v1/tickets?search=${uniqueTag}&limit=5&sortOrder=asc`)
      .set("Authorization", `Bearer ${orgAAdminToken}`);
    const desc = await request(app)
      .get(`/api/v1/tickets?search=${uniqueTag}&limit=5&sortOrder=desc`)
      .set("Authorization", `Bearer ${orgAAdminToken}`);

    const ascFirst = new Date(asc.body.data.tickets[0].createdAt).getTime();
    const descFirst = new Date(desc.body.data.tickets[0].createdAt).getTime();
    expect(ascFirst).toBeLessThan(descFirst);
  });

  it("enforces tenant isolation even when searching or supplying another organisation's cursor", async () => {
    const orgASample = await prisma.ticket.findUniqueOrThrow({ where: { id: createdIds[0] } });
    const orgACursor = encodeTicketCursor(orgASample);

    const orgBSearch = await request(app)
      .get(`/api/v1/tickets?search=${uniqueTag}&cursor=${encodeURIComponent(orgACursor)}`)
      .set("Authorization", `Bearer ${orgBAdminToken}`);

    expect(orgBSearch.status).toBe(200);
    expect(orgBSearch.body.data.tickets).toEqual([]);
    expect(orgBSearch.body.data.pagination.hasMore).toBe(false);

    // Ensure Store Manager (FR-1.08) still only sees their assigned store
    const managerRes = await request(app)
      .get(`/api/v1/tickets?search=${uniqueTag}&limit=50`)
      .set("Authorization", `Bearer ${orgAManagerToken}`);

    expect(managerRes.status).toBe(200);
    for (const t of managerRes.body.data.tickets) {
      expect(t.propertyId).toBe(orgAProp1Id);
    }
  });
});
