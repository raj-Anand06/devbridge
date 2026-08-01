import { inspectRuntimeEnv } from "@/lib/env";

type DependencyState = "ready" | "degraded" | "unready";
type HealthState = "ready" | "degraded" | "unready";

export type HealthBody = {
  status: HealthState;
  dependencies: {
    database: DependencyState;
    redis: DependencyState;
  };
  service_version?: string;
};

export function getReadiness(): { httpStatus: number; body: HealthBody } {
  const env = inspectRuntimeEnv();

  if (!env.ok) {
    return {
      httpStatus: 503,
      body: {
        status: "degraded",
        dependencies: { database: "degraded", redis: "degraded" },
      },
    };
  }

  const database: DependencyState = env.env?.DATABASE_URL ? "ready" : "degraded";
  const redis: DependencyState =
    env.env?.UPSTASH_REDIS_REST_URL && env.env.UPSTASH_REDIS_REST_TOKEN
      ? "ready"
      : "degraded";
  const status: HealthState = database === "ready" && redis === "ready" ? "ready" : "degraded";

  return {
    httpStatus: status === "ready" ? 200 : 503,
    body: {
      status,
      dependencies: { database, redis },
      service_version: env.env?.DEVBRIDGE_SERVICE_VERSION || undefined,
    },
  };
}
