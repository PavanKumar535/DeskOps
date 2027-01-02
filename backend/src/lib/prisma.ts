import "dotenv/config";
import { PrismaClient } from "../generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
    throw new Error("DATABASE_URL is not configured");
}

const parsedPoolMax = Number(process.env.DB_POOL_MAX);
const poolMax =
    Number.isInteger(parsedPoolMax) && parsedPoolMax >= 1 && parsedPoolMax <= 100
        ? parsedPoolMax
        : 25;

const adapter = new PrismaPg({
    connectionString,
    max: poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
});

const prisma = new PrismaClient({
    adapter,
});

export default prisma;