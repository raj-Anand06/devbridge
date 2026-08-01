"use server";

import { revalidatePath } from "next/cache";

import { AppError, isAppError } from "@/lib/errors/app-error";
import { generateRequestId } from "@/server/http/request-context";
import {
  createMcpTokenForTenant,
  revokeMcpTokenForTenant,
} from "@/server/repositories/mcp-tokens";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";

export type CreateTokenActionResult =
  | {
      ok: true;
      rawToken: string;
      expiresAt: string;
    }
  | {
      ok: false;
      code: string;
      message: string;
      requestId: string;
    };

export type RevokeTokenActionResult =
  | {
      ok: true;
      changed: boolean;
    }
  | {
      ok: false;
      code: string;
      message: string;
      requestId: string;
    };

export async function createMcpTokenAction(
  slug: string,
  formData: FormData,
): Promise<CreateTokenActionResult> {
  const requestId = generateRequestId();

  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    const created = await createMcpTokenForTenant(tenant.ctx, {
      label: String(formData.get("label") ?? ""),
    });

    revalidatePath(`/w/${tenant.workspace.slug}/mcp-tokens`);

    return {
      ok: true,
      rawToken: created.rawToken,
      expiresAt: created.expiresAt,
    };
  } catch (error) {
    return toSafeActionError(error, requestId);
  }
}

export async function revokeMcpTokenAction(
  slug: string,
  tokenId: string,
): Promise<RevokeTokenActionResult> {
  const requestId = generateRequestId();

  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await revokeMcpTokenForTenant(tenant.ctx, tokenId);

    revalidatePath(`/w/${tenant.workspace.slug}/mcp-tokens`);

    return {
      ok: true,
      changed: result.changed,
    };
  } catch (error) {
    return toSafeActionError(error, requestId);
  }
}

function toSafeActionError(error: unknown, requestId: string) {
  const safeError = isAppError(error)
    ? error
    : new AppError({
        code: "INTERNAL_ERROR",
        requestId,
        stage: "authorization",
        cause: error,
      });

  return {
    ok: false as const,
    code: safeError.code,
    message: safeError.message,
    requestId: safeError.requestId,
  };
}
