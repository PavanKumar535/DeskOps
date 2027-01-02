/**
 * Controlled local/staging BullMQ SLA worker interruption & recovery verifier.
 *
 * SAFETY: Never run against production databases or production Redis.
 *
 * Prerequisites:
 *   - PostgreSQL running and migrated (DATABASE_URL)
 *   - Redis running (REDIS_URL, default redis://localhost:6379)
 *   - Backend built (`npm run build`) and seeded (`npm run seed`)
 *
 * Usage (from backend/):
 *   node scripts/verify-worker-recovery.mjs
 */
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const prisma = require(path.resolve("dist/lib/prisma.js")).default;
const { checkRedisHealth } = require(path.resolve("dist/lib/redis.js"));
const { slaQueue, buildSlaJobId, closeSlaQueue } = require(path.resolve("dist/queues/sla.queue.js"));
const { scheduleTicketSlaJobs } = require(path.resolve("dist/services/sla.service.js"));

if (process.env.NODE_ENV === "production") {
  console.error("REFUSING TO RUN: verify-worker-recovery.mjs must never run with NODE_ENV=production.");
  process.exit(1);
}

function spawnWorker() {
  const child = spawn(process.execPath, [path.resolve("dist/workers/sla.worker.js")], {
    env: { ...process.env, NODE_ENV: "development" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.stdout.write(`[worker:${child.pid}] ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`[worker:${child.pid}:err] ${d}`));
  return child;
}

async function main() {
  const redis = await checkRedisHealth(2000);
  if (!redis.connected) {
    console.error(`BLOCKED: Redis is unreachable (${redis.message}). Start Redis (e.g. docker compose up -d redis) first.`);
    process.exit(2);
  }

  const orgA = await prisma.organisation.findFirstOrThrow({ where: { name: "Acme Facilities Management" } });
  const orgB = await prisma.organisation.findFirstOrThrow({ where: { name: "Apex Property Holdings" } });
  const propA = await prisma.property.findFirstOrThrow({ where: { organisationId: orgA.id } });
  const unitA = await prisma.unit.findFirstOrThrow({ where: { propertyId: propA.id, organisationId: orgA.id } });
  const adminA = await prisma.user.findFirstOrThrow({ where: { organisationId: orgA.id, role: "ORG_ADMIN" } });

  const now = new Date();
  const activeDeadline = new Date(now.getTime() + 2500);

  // 1. Create active ticket eligible for SLA escalation
  const activeTicket = await prisma.ticket.create({
    data: {
      title: "[Recovery Test] Active SLA escalation",
      description: "Verifies escalation survives mid-job worker crash and restart.",
      priority: "URGENT",
      status: "IN_PROGRESS",
      organisationId: orgA.id,
      propertyId: propA.id,
      unitId: unitA.id,
      createdById: adminA.id,
      slaStartedAt: now,
      slaDeadline: activeDeadline,
      slaVersion: 1,
    },
  });

  // 2. Create terminal ticket (RESOLVED) and cross-tenant ticket to prove guards hold
  const resolvedTicket = await prisma.ticket.create({
    data: {
      title: "[Recovery Test] Resolved ticket guard",
      description: "Must never be escalated even if a stale job exists in Redis.",
      priority: "URGENT",
      status: "RESOLVED",
      resolvedAt: now,
      organisationId: orgA.id,
      propertyId: propA.id,
      unitId: unitA.id,
      createdById: adminA.id,
      slaStartedAt: now,
      slaDeadline: activeDeadline,
      slaVersion: 1,
    },
  });

  const startedAt = new Date();
  await scheduleTicketSlaJobs(activeTicket, { now: startedAt });

  // Inject stale escalation job targeting resolved ticket + mismatched orgId job
  await slaQueue.add(
    "sla-escalation",
    {
      type: "escalation",
      ticketId: resolvedTicket.id,
      organisationId: orgA.id,
      slaVersion: 1,
      slaDeadlineIso: activeDeadline.toISOString(),
    },
    { jobId: buildSlaJobId("escalation", orgA.id, resolvedTicket.id, 1), delay: 1000 }
  );
  await slaQueue.add(
    "sla-escalation",
    {
      type: "escalation",
      ticketId: activeTicket.id,
      organisationId: orgB.id, // deliberately wrong tenant
      slaVersion: 1,
      slaDeadlineIso: activeDeadline.toISOString(),
    },
    { jobId: `sla-escalation_${orgB.id}_${activeTicket.id}_v1_spoof`, delay: 1000 }
  );

  console.log("Enqueued jobs. Starting worker #1...");
  const worker1 = spawnWorker();

  // Wait briefly, then terminate worker #1 abruptly near job execution window
  await delay(1500);
  console.log(`Terminating worker #1 (PID ${worker1.pid}) with SIGKILL...`);
  worker1.kill("SIGKILL");
  await delay(500);

  const countsAfterKill = await slaQueue.getJobCounts();
  console.log("Queue counts after SIGKILL:", JSON.stringify(countsAfterKill));

  // Restart worker #2 and wait for stalled lock expiry + recovery
  console.log("Starting worker #2 for recovery...");
  const worker2 = spawnWorker();

  const waitUntil = Date.now() + 45_000;
  let refreshed = await prisma.ticket.findUniqueOrThrow({ where: { id: activeTicket.id } });
  while (!refreshed.slaEscalatedAt && Date.now() < waitUntil) {
    await delay(1000);
    refreshed = await prisma.ticket.findUniqueOrThrow({ where: { id: activeTicket.id } });
  }

  // Give any duplicate/stale jobs a moment to settle
  await delay(2000);

  const escalationEvents = await prisma.ticketEvent.findMany({
    where: { ticketId: activeTicket.id, organisationId: orgA.id, eventType: "SLA_ESCALATED_100" },
  });
  const resolvedRefreshed = await prisma.ticket.findUniqueOrThrow({ where: { id: resolvedTicket.id } });
  const orgBLeakEvents = await prisma.ticketEvent.findMany({
    where: { ticketId: activeTicket.id, organisationId: orgB.id },
  });

  worker2.kill("SIGTERM");
  await delay(500);

  const results = {
    activeTicketEscalated: Boolean(refreshed.slaEscalatedAt),
    escalationEventCount: escalationEvents.length,
    noDuplicateEscalations: escalationEvents.length === 1,
    resolvedTicketUnescalated: resolvedRefreshed.slaEscalatedAt === null,
    tenantIsolationPreserved: orgBLeakEvents.length === 0,
  };

  console.log("VERIFICATION RESULTS:", JSON.stringify(results, null, 2));

  // Clean up synthetic test records
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [activeTicket.id, resolvedTicket.id] } } });
  await prisma.ticketEvent.deleteMany({ where: { ticketId: { in: [activeTicket.id, resolvedTicket.id] } } });
  await prisma.ticket.deleteMany({ where: { id: { in: [activeTicket.id, resolvedTicket.id] } } });

  await closeSlaQueue();
  await prisma.$disconnect();

  const allPassed = Object.values(results).every(Boolean);
  process.exit(allPassed ? 0 : 1);
}

main().catch(async (err) => {
  console.error("Recovery verification failed:", err);
  await closeSlaQueue();
  await prisma.$disconnect();
  process.exit(1);
});
