import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { AppError } from "./app-error";
import {
  ERROR_CODES,
  ERROR_REGISTRY,
  type RecoveryAction,
  type RetryClassification,
} from "./codes";
import { toRestError } from "./map-to-rest";

const retryClassifications = new Set<RetryClassification>([
  "never",
  "after_user_action",
  "after_retry_after",
  "safe_read_retry",
  "idempotent_result_replay",
  "reconciliation_required",
  "operator_action_required",
]);

const recoveryActions = new Set<RecoveryAction>([
  "reconnect_provider",
  "request_approval",
  "renew_approval",
  "step_up",
  "wait_retry_after",
  "inspect_idempotent_result",
  "run_reconciliation",
  "contact_owner",
  "operator_investigation",
  "fix_input",
  "none",
]);

describe("REST error contract", () => {
  it("keeps every registered stable code complete and safely mappable", () => {
    expect(Object.keys(ERROR_REGISTRY).sort()).toEqual([...ERROR_CODES].sort());

    for (const code of ERROR_CODES) {
      const entry = ERROR_REGISTRY[code];
      const mapped = toRestError(
        new AppError({
          code,
          requestId: "req_errorcontract00000001",
          stage: "validation",
        }),
        "req_unused",
      );

      expect(entry.safeMessage.trim()).not.toHaveLength(0);
      expect(entry.safeMessage).not.toMatch(/[\r\n]/);
      expect(retryClassifications.has(entry.retryClassification)).toBe(true);
      expect(recoveryActions.has(entry.recoveryAction)).toBe(true);
      expect(mapped.status).toBe(entry.httpStatus);
      expect(mapped.body.error).toMatchObject({
        code,
        message: entry.safeMessage,
        request_id: "req_errorcontract00000001",
        retry_classification: entry.retryClassification,
        recovery_action: entry.recoveryAction,
      });
    }
  });

  it("never serializes an unexpected error's message, stack, or cause", () => {
    const internalCause = new Error(
      "postgresql://user:secret@example.test/devbridge raw provider body",
    );
    const mapped = toRestError(internalCause, "req_redactiontest00000001");
    const serialized = JSON.stringify(mapped.body);

    expect(mapped.status).toBe(500);
    expect(mapped.body.error).toMatchObject({
      code: "INTERNAL_ERROR",
      request_id: "req_redactiontest00000001",
      retry_classification: "operator_action_required",
      recovery_action: "operator_investigation",
    });
    expect(serialized).not.toContain("postgresql:");
    expect(serialized).not.toContain("raw provider body");
    expect(serialized).not.toContain("stack");
  });

  it("preserves only explicit safe details across generated stable errors", () => {
    fc.assert(
      fc.property(fc.constantFrom(...ERROR_CODES), fc.integer(), (code, attempt) => {
        const mapped = toRestError(
          new AppError({
            code,
            requestId: "req_safedetails000000001",
            stage: "provider_call",
            safeDetails: { attempt },
            cause: new Error("must not be serialized"),
          }),
          "req_unused",
        );

        expect(mapped.body.error.safe_details).toEqual({ attempt });
        expect(JSON.stringify(mapped.body)).not.toContain("must not be serialized");
      }),
      { numRuns: 40 },
    );
  });
});
