"use server";

import { revalidatePath } from "next/cache";

import { AppError, isAppError } from "@/lib/errors/app-error";
import { generateRequestId } from "@/server/http/request-context";
import {
  connectGithubIdentityForTenant,
  connectVercelApiTokenCredentialForTenant,
  connectVercelMetadataForTenant,
  disableProviderConnectionForTenant,
} from "@/server/repositories/provider-connections";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";

export type ProviderActionResult =
  | {
      ok: true;
      message: string;
    }
  | {
      ok: false;
      code: string;
      message: string;
      requestId: string;
    };

export async function connectGithubIdentityAction(slug: string): Promise<ProviderActionResult> {
  const requestId = generateRequestId();

  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await connectGithubIdentityForTenant(tenant.ctx);

    revalidatePath(`/w/${tenant.workspace.slug}/providers`);

    return {
      ok: true,
      message: `GitHub identity linked as read-only metadata. Credential version v${result.credentialVersion}.`,
    };
  } catch (error) {
    return toSafeActionError(error, requestId);
  }
}

export async function connectVercelMetadataAction(slug: string): Promise<ProviderActionResult> {
  const requestId = generateRequestId();

  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await connectVercelMetadataForTenant(tenant.ctx);

    revalidatePath(`/w/${tenant.workspace.slug}/providers`);

    return {
      ok: true,
      message: `Vercel metadata-only connection linked. Credential version v${result.credentialVersion}.`,
    };
  } catch (error) {
    return toSafeActionError(error, requestId);
  }
}

export async function connectVercelTokenAction(
  slug: string,
  input: {
    apiToken: string;
    label: string;
    teamId?: string;
  },
): Promise<ProviderActionResult> {
  const requestId = generateRequestId();

  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await connectVercelApiTokenCredentialForTenant(tenant.ctx, input);

    revalidatePath(`/w/${tenant.workspace.slug}/providers`);

    return {
      ok: true,
      message: `Vercel API token encrypted and connected. Credential version v${result.credentialVersion}.`,
    };
  } catch (error) {
    return toSafeActionError(error, requestId);
  }
}

export async function disableProviderConnectionAction(
  slug: string,
  providerConnectionId: string,
): Promise<ProviderActionResult> {
  const requestId = generateRequestId();

  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await disableProviderConnectionForTenant(tenant.ctx, providerConnectionId);

    revalidatePath(`/w/${tenant.workspace.slug}/providers`);

    return {
      ok: true,
      message: result.changed
        ? "Provider connection disabled."
        : "Provider connection was already disabled.",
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
