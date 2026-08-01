import type { ErrorCode, ErrorStage } from "@/lib/errors/codes";

export type SafeLogEvent = {
  timestamp: string;
  level: "info" | "warning" | "error" | "critical";
  event_name: string;
  service_version?: string;
  environment?: "development" | "preview" | "production";
  request_id: string;
  route_class?: string;
  route_name?: string;
  tool_name?: string;
  provider_kind?: string;
  operation_class?: string;
  outcome?: string;
  error_code?: ErrorCode;
  stage?: ErrorStage;
  duration_ms?: number;
  attempt_count?: number;
  risk_level?: "low" | "medium" | "high" | "critical";
};

export function safeLog(event: Omit<SafeLogEvent, "timestamp">) {
  const payload: SafeLogEvent = {
    timestamp: new Date().toISOString(),
    ...event,
  };

  const line = JSON.stringify(payload);
  if (event.level === "error" || event.level === "critical") {
    console.error(line);
    return;
  }

  if (event.level === "warning") {
    console.warn(line);
    return;
  }

  console.log(line);
}
