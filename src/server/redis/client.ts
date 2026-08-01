import "server-only";

import { Redis } from "@upstash/redis";

import { getRuntimeEnv } from "@/lib/env";

let redis: Redis | null = null;

function createRedisClient() {
  const env = getRuntimeEnv();
  if (!env.UPSTASH_REDIS_REST_URL || !env.UPSTASH_REDIS_REST_TOKEN) {
    throw new Error("Upstash Redis URL and token are required before initializing Redis.");
  }

  return new Redis({
    url: env.UPSTASH_REDIS_REST_URL,
    token: env.UPSTASH_REDIS_REST_TOKEN,
    enableTelemetry: false,
  });
}

export function getRedis() {
  if (!redis) {
    redis = createRedisClient();
  }

  return redis;
}

export function isRedisConfigured() {
  const env = getRuntimeEnv();
  return Boolean(env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN);
}
