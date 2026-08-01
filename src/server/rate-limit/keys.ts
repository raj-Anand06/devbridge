import { RATE_LIMIT_POLICY_VERSION } from "./policy";

export function rateLimitKey(parts: {
  environment: "development" | "preview" | "production";
  workspaceId?: string;
  subject: string;
  className: string;
}) {
  const workspace = parts.workspaceId ? `workspace:${parts.workspaceId}:` : "";
  return `devbridge:rl:${RATE_LIMIT_POLICY_VERSION}:${parts.environment}:${workspace}${parts.subject}:class:${parts.className}`;
}
