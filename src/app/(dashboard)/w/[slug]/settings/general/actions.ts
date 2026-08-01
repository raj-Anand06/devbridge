"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AppError, isAppError } from "@/lib/errors/app-error";
import { generateRequestId } from "@/server/http/request-context";
import {
  updateWorkspacePolicyForTenant,
  workspacePolicyOptions,
} from "@/server/repositories/workspace-policy";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";

export async function updateWorkspacePolicyAction(slug: string, formData: FormData): Promise<void> {
  const requestId = generateRequestId();
  let redirectPath = settingsPath(slug);

  try {
    const rolloutStage = String(formData.get("rollout_stage") ?? "");
    const enabledProviderKinds = formData.getAll("enabled_provider_kind").map(String);
    const enabledToolCategories = formData.getAll("enabled_tool_category").map(String);

    if (!workspacePolicyOptions.rolloutStages.includes(rolloutStage as never)) {
      throw new AppError({
        code: "INVALID_REQUEST",
        requestId,
        stage: "validation",
        safeDetails: { field: "rollout_stage" },
      });
    }
    if (!enabledProviderKinds.every((value) => workspacePolicyOptions.providerKinds.includes(value as never))) {
      throw new AppError({
        code: "INVALID_REQUEST",
        requestId,
        stage: "validation",
        safeDetails: { field: "enabled_provider_kind" },
      });
    }
    if (!enabledToolCategories.every((value) => workspacePolicyOptions.toolCategories.includes(value as never))) {
      throw new AppError({
        code: "INVALID_REQUEST",
        requestId,
        stage: "validation",
        safeDetails: { field: "enabled_tool_category" },
      });
    }

    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await updateWorkspacePolicyForTenant(tenant.ctx, {
      rolloutStage: rolloutStage as (typeof workspacePolicyOptions.rolloutStages)[number],
      memberSelfTokenAllowed: formData.get("member_self_token_allowed") === "on",
      enabledProviderKinds: enabledProviderKinds as (typeof workspacePolicyOptions.providerKinds)[number][],
      enabledToolCategories:
        enabledToolCategories as (typeof workspacePolicyOptions.toolCategories)[number][],
    });

    revalidatePath(settingsPath(tenant.workspace.slug));
    redirectPath = `${settingsPath(tenant.workspace.slug)}?policy_action=${
      result.changed ? "updated" : "unchanged"
    }&policy_version=${result.policy.version}`;
  } catch (error) {
    const safeError = isAppError(error)
      ? error
      : new AppError({ code: "INTERNAL_ERROR", requestId, stage: "authorization", cause: error });
    redirectPath = `${settingsPath(slug)}?policy_error=${encodeURIComponent(
      safeError.code,
    )}&request_id=${encodeURIComponent(safeError.requestId)}`;
  }

  redirect(redirectPath);
}

function settingsPath(slug: string) {
  return `/w/${encodeURIComponent(slug)}/settings/general`;
}
