import { ERROR_REGISTRY } from "./codes";
import { AppError, isAppError } from "./app-error";

export type RestErrorEnvelope = {
  error: {
    code: string;
    message: string;
    request_id: string;
    retry_classification: string;
    recovery_action: string;
    safe_details?: Record<string, string | number | boolean | null>;
  };
};

export function toRestError(error: unknown, requestId: string): {
  status: number;
  body: RestErrorEnvelope;
} {
  const appError = isAppError(error)
    ? error
    : new AppError({
        code: "INTERNAL_ERROR",
        requestId,
        stage: "validation",
        cause: error,
      });
  const registry = ERROR_REGISTRY[appError.code];

  return {
    status: appError.httpStatus,
    body: {
      error: {
        code: appError.code,
        message: registry.safeMessage,
        request_id: appError.requestId,
        retry_classification: registry.retryClassification,
        recovery_action: registry.recoveryAction,
        safe_details: appError.safeDetails,
      },
    },
  };
}
