import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../src/app";
import prisma from "../src/lib/prisma";
import { seedDatabase } from "../src/scripts/seed";
import { signToken } from "../src/utils/jwt";
import { getPropertyBusinessHoursConfig } from "../src/services/businessHours.service";

describe("Business calendar APIs", () => {
  let adminToken: string;
  let residentToken: string;
  let otherAdminToken: string;
  let propertyId: string;
  let organisationId: string;
  let otherOrganisationId: string;
  let originalHours: { timezone: string; businessStartMinute: number | null; businessEndMinute: number | null; workingDays: number[] };

  beforeAll(async () => {
    await seedDatabase();
    const admin = await prisma.user.findFirstOrThrow({ where: { email: "admin@acme.com" } });
    const resident = await prisma.user.findFirstOrThrow({ where: { email: "resident@acme.com" } });
    const otherAdmin = await prisma.user.findFirstOrThrow({ where: { email: "admin@apex.com" } });
    const property = await prisma.property.findFirstOrThrow({ where: { organisationId: admin.organisationId } });
    originalHours = { timezone: property.timezone, businessStartMinute: property.businessStartMinute, businessEndMinute: property.businessEndMinute, workingDays: property.workingDays };
    organisationId = admin.organisationId;
    otherOrganisationId = otherAdmin.organisationId;
    propertyId = property.id;
    adminToken = signToken(admin);
    residentToken = signToken(resident);
    otherAdminToken = signToken(otherAdmin);
  });

  afterAll(async () => {
    if (propertyId && originalHours) await prisma.property.update({ where: { id_organisationId: { id: propertyId, organisationId } }, data: originalHours });
    await prisma.$disconnect();
  });

  it("requires administrator access and validates schedule input", async () => {
    expect((await request(app).get("/api/v1/business-calendar").set("Authorization", `Bearer ${residentToken}`)).status).toBe(403);
    expect((await request(app).put(`/api/v1/business-calendar/properties/${propertyId}/hours`).set("Authorization", `Bearer ${adminToken}`).send({ timezone: "Not/AZone", businessStartMinute: 540, businessEndMinute: 1020, workingDays: [1, 1] })).status).toBe(400);
  });

  it("persists property business hours and lists the stored configuration", async () => {
    const updated = await request(app).put(`/api/v1/business-calendar/properties/${propertyId}/hours`).set("Authorization", `Bearer ${adminToken}`).send({ timezone: "Asia/Kolkata", businessStartMinute: 555, businessEndMinute: 1050, workingDays: [1, 2, 3, 4, 5] });
    expect(updated.status).toBe(200);
    expect(updated.body.data.property.businessStartMinute).toBe(555);
    const calculationConfig = await getPropertyBusinessHoursConfig(propertyId, organisationId);
    expect(calculationConfig).toMatchObject({ timezone: "Asia/Kolkata", startMinute: 555, endMinute: 1050, workingDays: [1, 2, 3, 4, 5] });
    const listed = await request(app).get("/api/v1/business-calendar").set("Authorization", `Bearer ${adminToken}`);
    expect(listed.body.data.properties.find((item: { id: string }) => item.id === propertyId).workingDays).toEqual([1, 2, 3, 4, 5]);
  });

  it("supports organisation-scoped holiday create, update, duplicate rejection and deletion", async () => {
    const date = `2028-04-${String((Date.now() % 27) + 1).padStart(2, "0")}`;
    const created = await request(app).post("/api/v1/business-calendar/holidays").set("Authorization", `Bearer ${adminToken}`).send({ name: "Calendar API test", date });
    expect(created.status).toBe(201);
    const id = created.body.data.holiday.id;
    expect((await request(app).post("/api/v1/business-calendar/holidays").set("Authorization", `Bearer ${adminToken}`).send({ name: "Duplicate", date })).status).toBe(409);
    expect((await request(app).put(`/api/v1/business-calendar/holidays/${id}`).set("Authorization", `Bearer ${adminToken}`).send({ name: "Updated test holiday", date })).status).toBe(200);
    expect((await request(app).delete(`/api/v1/business-calendar/holidays/${id}`).set("Authorization", `Bearer ${adminToken}`)).status).toBe(200);
  });

  it("supports shutdown CRUD, rejects conflicts, and blocks cross-tenant access", async () => {
    const created = await request(app).post(`/api/v1/business-calendar/properties/${propertyId}/shutdowns`).set("Authorization", `Bearer ${adminToken}`).send({ dayOfWeek: 1, startMinute: 900, endMinute: 960 });
    expect(created.status).toBe(201);
    const id = created.body.data.shutdownWindow.id;
    expect((await request(app).post(`/api/v1/business-calendar/properties/${propertyId}/shutdowns`).set("Authorization", `Bearer ${adminToken}`).send({ dayOfWeek: 1, startMinute: 930, endMinute: 990 })).status).toBe(409);
    expect((await request(app).put(`/api/v1/business-calendar/shutdowns/${id}`).set("Authorization", `Bearer ${otherAdminToken}`).send({ dayOfWeek: 1, startMinute: 800, endMinute: 900 })).status).toBe(404);
    expect((await request(app).delete(`/api/v1/business-calendar/shutdowns/${id}`).set("Authorization", `Bearer ${adminToken}`)).status).toBe(200);
    expect(organisationId).not.toBe(otherOrganisationId);
  });
});
