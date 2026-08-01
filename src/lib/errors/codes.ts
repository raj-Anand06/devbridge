export const ERROR_CODES = [
  "INVALID_JSON",
  "INVALID_REQUEST",
  "METHOD_NOT_ALLOWED",
  "AUTH_REQUIRED",
  "TOKEN_INVALID",
  "TOKEN_EXPIRED",
  "ACCESS_DENIED",
  "NOT_FOUND",
  "APPROVAL_REQUIRED",
  "APPROVAL_ALREADY_CONSUMED",
  "APPROVAL_DECISION_CONFLICT",
  "CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "WORKSPACE_INACTIVE",
  "DATABASE_UNAVAILABLE",
  "CONFIGURATION_INVALID",
  "PROVIDER_AUTH_EXPIRED",
  "PROVIDER_UNAVAILABLE",
  "PROVIDER_OUTCOME_UNKNOWN",
  "RATE_LIMITED",
  "RATE_LIMIT_SERVICE_UNAVAILABLE",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type RetryClassification =
  | "never"
  | "after_user_action"
  | "after_retry_after"
  | "safe_read_retry"
  | "idempotent_result_replay"
  | "reconciliation_required"
  | "operator_action_required";

export type RecoveryAction =
  | "reconnect_provider"
  | "request_approval"
  | "renew_approval"
  | "step_up"
  | "wait_retry_after"
  | "inspect_idempotent_result"
  | "run_reconciliation"
  | "contact_owner"
  | "operator_investigation"
  | "fix_input"
  | "none";

export type ErrorStage =
  | "admission"
  | "authentication"
  | "authorization"
  | "validation"
  | "rate_limit"
  | "idempotency_reservation"
  | "approval"
  | "pre_provider"
  | "provider_call"
  | "post_provider_persistence"
  | "reconciliation";

export const ERROR_REGISTRY: Record<
  ErrorCode,
  {
    httpStatus: number;
    safeMessage: string;
    retryClassification: RetryClassification;
    recoveryAction: RecoveryAction;
  }
> = {
  INVALID_JSON: {
    httpStatus: 400,
    safeMessage: "The request body is not valid JSON.",
    retryClassification: "never",
    recoveryAction: "fix_input",
  },
  INVALID_REQUEST: {
    httpStatus: 400,
    safeMessage: "The request is invalid.",
    retryClassification: "never",
    recoveryAction: "fix_input",
  },
  METHOD_NOT_ALLOWED: {
    httpStatus: 405,
    safeMessage: "This method is not supported for this route.",
    retryClassification: "never",
    recoveryAction: "none",
  },
  AUTH_REQUIRED: {
    httpStatus: 401,
    safeMessage: "Authentication is required.",
    retryClassification: "after_user_action",
    recoveryAction: "none",
  },
  TOKEN_INVALID: {
    httpStatus: 401,
    safeMessage: "The MCP token is invalid or unavailable.",
    retryClassification: "after_user_action",
    recoveryAction: "none",
  },
  TOKEN_EXPIRED: {
    httpStatus: 401,
    safeMessage: "The MCP token has expired.",
    retryClassification: "after_user_action",
    recoveryAction: "none",
  },
  ACCESS_DENIED: {
    httpStatus: 403,
    safeMessage: "Access denied.",
    retryClassification: "after_user_action",
    recoveryAction: "contact_owner",
  },
  NOT_FOUND: {
    httpStatus: 404,
    safeMessage: "The requested resource was not found.",
    retryClassification: "never",
    recoveryAction: "none",
  },
  APPROVAL_REQUIRED: {
    httpStatus: 409,
    safeMessage: "This action requires approval.",
    retryClassification: "after_user_action",
    recoveryAction: "request_approval",
  },
  APPROVAL_ALREADY_CONSUMED: {
    httpStatus: 409,
    safeMessage: "This approval was already consumed.",
    retryClassification: "idempotent_result_replay",
    recoveryAction: "inspect_idempotent_result",
  },
  APPROVAL_DECISION_CONFLICT: {
    httpStatus: 409,
    safeMessage: "The approval request is no longer pending.",
    retryClassification: "never",
    recoveryAction: "inspect_idempotent_result",
  },
  CONFLICT: {
    httpStatus: 409,
    safeMessage: "The requested change conflicts with existing state.",
    retryClassification: "never",
    recoveryAction: "fix_input",
  },
  IDEMPOTENCY_CONFLICT: {
    httpStatus: 409,
    safeMessage: "The idempotency key is already bound to a different request.",
    retryClassification: "never",
    recoveryAction: "fix_input",
  },
  WORKSPACE_INACTIVE: {
    httpStatus: 409,
    safeMessage: "This workspace is not active.",
    retryClassification: "after_user_action",
    recoveryAction: "contact_owner",
  },
  DATABASE_UNAVAILABLE: {
    httpStatus: 503,
    safeMessage: "The database is unavailable.",
    retryClassification: "operator_action_required",
    recoveryAction: "operator_investigation",
  },
  CONFIGURATION_INVALID: {
    httpStatus: 503,
    safeMessage: "DevBridge is not fully configured for this operation.",
    retryClassification: "operator_action_required",
    recoveryAction: "operator_investigation",
  },
  PROVIDER_AUTH_EXPIRED: {
    httpStatus: 424,
    safeMessage: "The provider connection needs to be reconnected.",
    retryClassification: "after_user_action",
    recoveryAction: "reconnect_provider",
  },
  PROVIDER_UNAVAILABLE: {
    httpStatus: 503,
    safeMessage: "The provider is unavailable.",
    retryClassification: "safe_read_retry",
    recoveryAction: "wait_retry_after",
  },
  PROVIDER_OUTCOME_UNKNOWN: {
    httpStatus: 202,
    safeMessage: "DevBridge cannot confirm whether the provider completed this action.",
    retryClassification: "reconciliation_required",
    recoveryAction: "run_reconciliation",
  },
  RATE_LIMITED: {
    httpStatus: 429,
    safeMessage: "Too many requests. Try again later.",
    retryClassification: "after_retry_after",
    recoveryAction: "wait_retry_after",
  },
  RATE_LIMIT_SERVICE_UNAVAILABLE: {
    httpStatus: 503,
    safeMessage: "The rate-limit service is unavailable.",
    retryClassification: "operator_action_required",
    recoveryAction: "operator_investigation",
  },
  INTERNAL_ERROR: {
    httpStatus: 500,
    safeMessage: "DevBridge hit an unexpected error.",
    retryClassification: "operator_action_required",
    recoveryAction: "operator_investigation",
  },
};
