import prisma from "../lib/prisma";
import { seedDatabase } from "./seed";

export async function runStagingSeedIfEnabled(
  env: NodeJS.ProcessEnv = process.env,
  seedFn: () => Promise<void> = seedDatabase
): Promise<boolean> {
  if (env.SEED_STAGING_DATA !== "true") {
    console.log("Skipping staging seed (SEED_STAGING_DATA is not set to 'true').");
    return false;
  }

  await seedFn();
  return true;
}

if (require.main === module || process.argv[1]?.endsWith("seed-staging.ts")) {
  runStagingSeedIfEnabled()
    .catch((err) => {
      console.error("Staging seed failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
