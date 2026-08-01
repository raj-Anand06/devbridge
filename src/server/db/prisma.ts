import "server-only";

import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "@prisma/client";

import { getRuntimeEnv } from "@/lib/env";

let prisma: PrismaClient | null = null;

function createPrismaClient() {
  const env = getRuntimeEnv();
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required before initializing Prisma.");
  }

  const adapter = new PrismaNeon({
    connectionString: env.DATABASE_URL,
  });

  return new PrismaClient({
    adapter,
    log:
      env.DEVBRIDGE_ENVIRONMENT === "development"
        ? ["warn", "error"]
        : ["error"],
  });
}

export function getPrisma() {
  if (!prisma) {
    prisma = createPrismaClient();
  }

  return prisma;
}
