import { Queue, JobsOptions } from "bullmq";
import { createRedisConnection } from "../lib/redis";

export const SLA_QUEUE_NAME = "ticket-sla";

export type SlaJobType = "warning" | "escalation";

export interface SlaJobData {
  type: SlaJobType;
  ticketId: string;
  organisationId: string;
  slaVersion: number;
  slaDeadlineIso: string;
}

export interface SlaQueueLike {
  add(
    name: string,
    data: SlaJobData,
    opts?: JobsOptions
  ): Promise<{ id?: string }>;
  getJob(jobId: string): Promise<{ remove: () => Promise<void> } | null | undefined>;
  close(): Promise<void>;
}

const isTestEnv = process.env.NODE_ENV === "test";

let lastSlaQueueErrorLog = 0;

const connection = createRedisConnection("queue");

export const slaQueue = new Queue<SlaJobData>(SLA_QUEUE_NAME, {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 2000,
    },
    removeOnComplete: 200,
    removeOnFail: 200,
  },
});

slaQueue.on("error", (err: Error) => {
  if (!isTestEnv) {
    const now = Date.now();
    if (now - lastSlaQueueErrorLog > 30000) {
      lastSlaQueueErrorLog = now;
      console.warn(`[SLA Queue] Notice: ${err.message}`);
    }
  }
});

if (!isTestEnv) {
  console.log("[SLA Queue] Initialized");
}

/**
 * Deterministic BullMQ job ID without colons (BullMQ forbids ":" in custom job IDs).
 * Includes slaVersion so updated deadlines create distinct jobs while preventing
 * duplicate jobs for the same ticket and SLA version.
 */
export function buildSlaJobId(
  type: SlaJobType,
  organisationId: string,
  ticketId: string,
  slaVersion: number
): string {
  return `sla-${type}_${organisationId}_${ticketId}_v${slaVersion}`;
}

export function getSlaJobName(type: SlaJobType): string {
  return type === "warning" ? "sla-warning" : "sla-escalation";
}

export async function closeSlaQueue(): Promise<void> {
  try {
    await slaQueue.close();
  } catch {
    // Ignore close errors during shutdown
  }
  try {
    await connection.quit();
  } catch {
    connection.disconnect();
  }
}
