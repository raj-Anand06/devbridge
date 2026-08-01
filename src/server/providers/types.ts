import type { TenantContext } from "@/server/tenant/context";

export type ProviderKind = "github" | "vercel" | "mongodb" | "jira";
export type ProviderOperationClass =
  | "read"
  | "search"
  | "database_read"
  | "write"
  | "deployment_preview"
  | "deployment_production"
  | "ci_rerun"
  | "webhook_sync";

export type ProviderCallBoundary = {
  boundaryReached: boolean;
  providerRequestId?: string;
};

export type ProviderCallResult<TSafeResult> = ProviderCallBoundary & {
  outcome: "success" | "failure" | "unknown";
  safeResult?: TSafeResult;
  normalizedErrorCode?: string;
};

export type ProviderAdapter<TInput, TOutput> = {
  kind: ProviderKind;
  operationClass: ProviderOperationClass;
  call(ctx: TenantContext, input: TInput): Promise<ProviderCallResult<TOutput>>;
};
