"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AppError, isAppError } from "@/lib/errors/app-error";
import { generateRequestId } from "@/server/http/request-context";
import {
  removeWorkspaceMemberForTenant,
  updateWorkspaceMemberRoleForTenant,
} from "@/server/repositories/members";
import {
  createWorkspaceInvitationForTenant,
  revokeWorkspaceInvitationForTenant,
} from "@/server/repositories/workspace-invitations";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";
import type { WorkspaceRole } from "@/server/tenant/context";

const WORKSPACE_ROLES: WorkspaceRole[] = ["OWNER", "ADMIN", "MEMBER", "VIEWER"];

export type CreateInvitationActionResult =
  | { ok: true; rawToken: string; expiresAt: string }
  | { ok: false; code: string; message: string; requestId: string };

export type RevokeInvitationActionResult =
  | { ok: true; changed: boolean }
  | { ok: false; code: string; message: string; requestId: string };

export async function createWorkspaceInvitationAction(
  slug: string,
  formData: FormData,
): Promise<CreateInvitationActionResult> {
  const requestId = generateRequestId();
  try {
    const role = String(formData.get("role") ?? "") as WorkspaceRole;
    const tenant = await resolveDashboardTenant(slug, requestId);
    const created = await createWorkspaceInvitationForTenant(tenant.ctx, role);
    revalidatePath(membersPath(tenant.workspace.slug));
    return { ok: true, rawToken: created.rawToken, expiresAt: created.expiresAt };
  } catch (error) {
    return toActionError(error, requestId);
  }
}

export async function revokeWorkspaceInvitationAction(
  slug: string,
  invitationId: string,
): Promise<RevokeInvitationActionResult> {
  const requestId = generateRequestId();
  try {
    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await revokeWorkspaceInvitationForTenant(tenant.ctx, invitationId);
    revalidatePath(membersPath(tenant.workspace.slug));
    return { ok: true, changed: result.changed };
  } catch (error) {
    return toActionError(error, requestId);
  }
}

export async function updateWorkspaceMemberRoleAction(
  slug: string,
  formData: FormData,
): Promise<void> {
  const requestId = generateRequestId();
  let redirectPath = membersPath(slug);

  try {
    const memberId = String(formData.get("member_id") ?? "");
    const role = String(formData.get("role") ?? "") as WorkspaceRole;

    if (!WORKSPACE_ROLES.includes(role)) {
      throw new AppError({
        code: "INVALID_REQUEST",
        requestId,
        stage: "validation",
        safeDetails: { field: "role" },
      });
    }

    const tenant = await resolveDashboardTenant(slug, requestId);
    const result = await updateWorkspaceMemberRoleForTenant(tenant.ctx, { memberId, role });

    revalidatePath(membersPath(tenant.workspace.slug));
    redirectPath = `${membersPath(tenant.workspace.slug)}?member_action=${encodeURIComponent(
      result.changed ? "role_updated" : "role_unchanged",
    )}`;
  } catch (error) {
    const safeError = toSafeActionError(error, requestId);
    redirectPath = `${membersPath(slug)}?member_error=${encodeURIComponent(
      safeError.code,
    )}&request_id=${encodeURIComponent(safeError.requestId)}`;
  }

  redirect(redirectPath);
}

export async function removeWorkspaceMemberAction(
  slug: string,
  formData: FormData,
): Promise<void> {
  const requestId = generateRequestId();
  let redirectPath = membersPath(slug);

  try {
    const memberId = String(formData.get("member_id") ?? "");
    const tenant = await resolveDashboardTenant(slug, requestId);
    await removeWorkspaceMemberForTenant(tenant.ctx, memberId);

    revalidatePath(membersPath(tenant.workspace.slug));
    redirectPath = `${membersPath(tenant.workspace.slug)}?member_action=removed`;
  } catch (error) {
    const safeError = toSafeActionError(error, requestId);
    redirectPath = `${membersPath(slug)}?member_error=${encodeURIComponent(
      safeError.code,
    )}&request_id=${encodeURIComponent(safeError.requestId)}`;
  }

  redirect(redirectPath);
}

function membersPath(slug: string) {
  return `/w/${encodeURIComponent(slug)}/settings/members`;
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
    code: safeError.code,
    requestId: safeError.requestId,
  };
}

function toActionError(error: unknown, requestId: string) {
  const safeError = isAppError(error)
    ? error
    : new AppError({ code: "INTERNAL_ERROR", requestId, stage: "authorization", cause: error });
  return {
    ok: false as const,
    code: safeError.code,
    message: safeError.message,
    requestId: safeError.requestId,
  };
}
