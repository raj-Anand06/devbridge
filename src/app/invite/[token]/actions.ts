"use server";

import { redirect } from "next/navigation";

import { AppError, isAppError } from "@/lib/errors/app-error";
import { requireDashboardSession } from "@/server/auth/dashboard-session";
import { generateRequestId } from "@/server/http/request-context";
import { acceptWorkspaceInvitationForDashboardUser } from "@/server/repositories/workspace-invitations";

export async function acceptWorkspaceInvitationAction(token: string): Promise<void> {
  const requestId = generateRequestId();
  let redirectPath = `/invite/${token}`;

  try {
    const session = await requireDashboardSession(requestId);
    const accepted = await acceptWorkspaceInvitationForDashboardUser({
      rawToken: token,
      userId: session.user.id,
      requestId,
    });
    redirectPath = `/w/${encodeURIComponent(accepted.workspaceSlug)}/overview?invitation=accepted`;
  } catch (error) {
    if (isAppError(error) && error.code === "AUTH_REQUIRED") {
      redirect(`/login?callbackUrl=${encodeURIComponent(`/invite/${token}`)}`);
    }

    const safeError = isAppError(error)
      ? error
      : new AppError({ code: "INTERNAL_ERROR", requestId, stage: "authorization", cause: error });
    redirectPath = `/invite/${token}?error=${encodeURIComponent(safeError.code)}&request_id=${encodeURIComponent(safeError.requestId)}`;
  }

  redirect(redirectPath);
}
