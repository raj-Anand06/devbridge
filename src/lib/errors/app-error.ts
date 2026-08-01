import { ERROR_REGISTRY, type ErrorCode, type ErrorStage } from "./codes";

export type AppErrorInit = {
  code: ErrorCode;
  requestId: string;
  stage: ErrorStage;
  safeDetails?: Record<string, string | number | boolean | null>;
  cause?: unknown;
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly requestId: string;
  readonly stage: ErrorStage;
  readonly safeDetails?: Record<string, string | number | boolean | null>;
  readonly internalCause?: unknown;

  constructor(init: AppErrorInit) {
    const registry = ERROR_REGISTRY[init.code];
    super(registry.safeMessage);
    this.name = "AppError";
    this.code = init.code;
    this.httpStatus = registry.httpStatus;
    this.requestId = init.requestId;
    this.stage = init.stage;
    this.safeDetails = init.safeDetails;
    this.internalCause = init.cause;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
