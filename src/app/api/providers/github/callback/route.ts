import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { AppError } from "@/lib/errors/app-error";
import { generateRequestId } from "@/server/http/request-context";
import {
  exchangeGithubCodeForToken,
  getGithubAuthenticatedUser,
} from "@/server/providers/github/oauth-client";
import { getGithubProviderOAuthConfig } from "@/server/providers/github/oauth-config";
import {
  GITHUB_PROVIDER_STATE_COOKIE,
  unsealGithubProviderOAuthState,
} from "@/server/providers/github/oauth-state";
import { connectGithubOAuthCredentialForTenant } from "@/server/repositories/provider-connections";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const requestId = generateRequestId();
  const url = new URL(request.url);
  const cookieStore = await cookies();
  const sealedState = cookieStore.get(GITHUB_PROVIDER_STATE_COOKIE)?.value;

  cookieStore.set({
    name: GITHUB_PROVIDER_STATE_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: url.protocol === "https:",
    path: "/",
    maxAge: 0,
  });

  let workspaceSlug = "devbridge";

  try {
    const oauthState = unsealGithubProviderOAuthState(sealedState, requestId);
    workspaceSlug = oauthState.workspaceSlug;

    const returnedState = url.searchParams.get("state") ?? "";
    if (returnedState !== oauthState.state) {
      throw new AppError({
        code: "INVALID_REQUEST",
        requestId,
        stage: "authorization",
        safeDetails: {
          provider: "github",
          reason: "state_mismatch",
        },
      });
    }

    const providerError = url.searchParams.get("error");
    if (providerError) {
      throw new AppError({
        code: "ACCESS_DENIED",
        requestId,
        stage: "authorization",
        safeDetails: {
          provider: "github",
          reason: "provider_denied",
        },
      });
    }

    const code = url.searchParams.get("code");
    if (!code) {
      throw new AppError({
        code: "INVALID_REQUEST",
        requestId,
        stage: "authorization",
        safeDetails: {
          provider: "github",
          reason: "missing_code",
        },
      });
    }

    const tenant = await resolveDashboardTenant(workspaceSlug, requestId);
    const config = getGithubProviderOAuthConfig(requestId);
    const token = await exchangeGithubCodeForToken({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      code,
      redirectUri: config.redirectUri,
      codeVerifier: oauthState.codeVerifier,
      requestId,
    });
    const user = await getGithubAuthenticatedUser({
      accessToken: token.accessToken,
      requestId,
    });

    await connectGithubOAuthCredentialForTenant(tenant.ctx, {
      token,
      user,
    });

    return redirectToProviders(request, workspaceSlug, "connected");
  } catch (error) {
    const code = error instanceof AppError ? error.code : "INTERNAL_ERROR";
    const reason =
      error instanceof AppError && typeof error.safeDetails?.reason === "string"
        ? error.safeDetails.reason
        : undefined;
    return redirectToProviders(request, workspaceSlug, "error", code, reason);
  }
}

function redirectToProviders(
  request: Request,
  workspaceSlug: string,
  result: "connected" | "error",
  code?: string,
  reason?: string,
) {
  const path = `/w/${encodeURIComponent(workspaceSlug)}/providers`;
  const url = new URL(path, request.url);

  url.searchParams.set("github_oauth", result);
  if (code) {
    url.searchParams.set("code", code);
  }
  if (reason) {
    url.searchParams.set("reason", reason);
  }

  return NextResponse.redirect(url);
}
