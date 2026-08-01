import "server-only";

import { getServerSession } from "next-auth/next";

import { AppError } from "@/lib/errors/app-error";
import { getDashboardAuthOptions } from "@/server/auth/dashboard-auth";
import {
  getOrCreateDashboardUser,
  type DashboardUser,
} from "@/server/repositories/auth-identities";

export type DashboardSessionContext = {
  user: DashboardUser;
  authProvider: string;
  requestId: string;
};

export async function requireDashboardSession(requestId: string): Promise<DashboardSessionContext> {
  const session = await getServerSession(getDashboardAuthOptions());
  const identity = session?.devbridgeAuth;

  if (!identity) {
    throw new AppError({
      code: "AUTH_REQUIRED",
      requestId,
      stage: "authentication",
    });
  }

  const user = await getOrCreateDashboardUser(
    {
      provider: identity.provider,
      subjectHash: identity.subjectHash,
      displayName: session.user?.name ?? null,
    },
    requestId,
  );

  return {
    user,
    authProvider: identity.provider,
    requestId,
  };
}
