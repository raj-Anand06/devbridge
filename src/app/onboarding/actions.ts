"use server";

import { redirect } from "next/navigation";

import { isAppError } from "@/lib/errors/app-error";
import { requireDashboardSession } from "@/server/auth/dashboard-session";
import { generateRequestId } from "@/server/http/request-context";
import { createWorkspaceForDashboardUser } from "@/server/repositories/workspaces";

export async function createWorkspaceAction(formData: FormData) {
  const requestId = generateRequestId();

  let session;
  try {
    session = await requireDashboardSession(requestId);
  } catch (error) {
    if (isAppError(error) && error.code === "AUTH_REQUIRED") {
      redirect("/login?callbackUrl=/onboarding");
    }

    throw error;
  }

  const name = String(formData.get("name") ?? "");
  const slug = String(formData.get("slug") ?? "");

  let workspace;
  try {
    workspace = await createWorkspaceForDashboardUser(
      {
        userId: session.user.id,
        name,
        slug,
      },
      requestId,
    );
  } catch (error) {
    if (isAppError(error)) {
      redirect(`/onboarding?error=${encodeURIComponent(error.code)}`);
    }

    throw error;
  }

  redirect(`/w/${workspace.slug}/overview`);
}
