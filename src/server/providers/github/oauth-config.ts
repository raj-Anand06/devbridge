import "server-only";

import { AppError } from "@/lib/errors/app-error";
import { getRuntimeEnv } from "@/lib/env";

export const GITHUB_PROVIDER_SCOPE = "read:user";

export function getGithubProviderOAuthConfig(requestId: string) {
  const env = getRuntimeEnv();
  const clientId = env.GITHUB_PROVIDER_CLIENT_ID || env.GITHUB_LOGIN_CLIENT_ID;
  const clientSecret = env.GITHUB_PROVIDER_CLIENT_SECRET || env.GITHUB_LOGIN_CLIENT_SECRET;
  const appUrl = env.NEXT_PUBLIC_APP_URL || env.NEXTAUTH_URL || "http://localhost:3000";
  const redirectUri =
    env.GITHUB_PROVIDER_CALLBACK_URL || new URL("/api/providers/github/callback", appUrl).toString();

  if (!clientId || !clientSecret) {
    throw new AppError({
      code: "CONFIGURATION_INVALID",
      requestId,
      stage: "validation",
      safeDetails: {
        provider: "github",
      },
    });
  }

  return {
    clientId,
    clientSecret,
    redirectUri,
    scope: GITHUB_PROVIDER_SCOPE,
  };
}
