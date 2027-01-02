import { Job, Worker } from "bullmq";
import IORedis from "ioredis";
import { createRedisConnection } from "../lib/redis";
import { SLA_QUEUE_NAME, SlaJobData } from "../queues/sla.queue";
import { executeSlaJob, ExecuteSlaJobResult } from "../services/sla.service";
import { executeOnCallPage, OnCallPageJobPayload } from "../services/oncall.service";

let slaWorkerInstance: Worker<SlaJobData, ExecuteSlaJobResult> | null = null;
let slaWorkerConnection: IORedis | null = null;
let lastWorkerErrorLog = 0;

export async function processSlaJob(
  job: Job<SlaJobData>
): Promise<ExecuteSlaJobResult> {
  try {
    if (job.name === "urgent-oncall-page") {
      await executeOnCallPage(job.data as unknown as OnCallPageJobPayload);
      return {
        status: "executed",
        type: "escalation",
        ticketId: job.data.ticketId,
        organisationId: job.data.organisationId,
        slaVersion: job.data.slaVersion ?? 0,
      };
    }
    return await executeSlaJob(job.data);
  } catch (err: any) {
    console.error(
      JSON.stringify({
        scope: "sla-worker",
        event: "job_processing_error",
        jobId: job.id,
        type: job.data?.type,
        ticketId: job.data?.ticketId,
        organisationId: job.data?.organisationId,
        attempt: job.attemptsMade + 1,
        maxAttempts: job.opts?.attempts ?? 1,
        error: err?.message || "Unknown error",
        timestamp: new Date().toISOString(),
      })
    );
    throw err;
  }
}

export function startSlaWorker(): Worker<SlaJobData, ExecuteSlaJobResult> {
  if (slaWorkerInstance) {
    return slaWorkerInstance;
  }

  slaWorkerConnection = createRedisConnection("worker");

  slaWorkerInstance = new Worker<SlaJobData, ExecuteSlaJobResult>(
    SLA_QUEUE_NAME,
    processSlaJob,
    {
      connection: slaWorkerConnection,
      concurrency: 5,
    }
  );

  slaWorkerInstance.on("error", (error: Error) => {
    const now = Date.now();
    if (process.env.NODE_ENV !== "test" && now - lastWorkerErrorLog > 30000) {
      lastWorkerErrorLog = now;
      console.warn(`[SLA Worker] Notice: ${error.message}`);
    }
  });

  slaWorkerInstance.on("failed", (job, error) => {
    const attemptsMade = job?.attemptsMade ?? 0;
    const maxAttempts = job?.opts?.attempts ?? 1;
    const exhausted = attemptsMade >= maxAttempts;

    console.error(
      JSON.stringify({
        scope: "sla-worker",
        event: exhausted ? "job_failed_permanently" : "job_retry_scheduled",
        jobId: job?.id ?? null,
        type: job?.data?.type ?? null,
        ticketId: job?.data?.ticketId ?? null,
        organisationId: job?.data?.organisationId ?? null,
        attemptsMade,
        maxAttempts,
        error: error.message,
        timestamp: new Date().toISOString(),
      })
    );
  });

  if (process.env.NODE_ENV !== "test") {
    console.log("[SLA Worker] Initialized");
  }

  return slaWorkerInstance;
}

export function getSlaWorkerStatus(): {
  started: boolean;
  running: boolean;
} {
  return {
    started: slaWorkerInstance !== null,
    running: slaWorkerInstance ? slaWorkerInstance.isRunning() : false,
  };
}

export async function stopSlaWorker(): Promise<void> {
  if (slaWorkerInstance) {
    try {
      await slaWorkerInstance.close();
    } catch {
      // Ignore close errors during shutdown
    }
    slaWorkerInstance = null;
  }

  if (slaWorkerConnection) {
    try {
      await slaWorkerConnection.quit();
    } catch {
      slaWorkerConnection.disconnect();
    }
    slaWorkerConnection = null;
  }
}

if (require.main === module) {
  startSlaWorker();

  const shutdown = async () => {
    console.log("[SLA Worker] Shutting down gracefully...");
    await stopSlaWorker();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}
