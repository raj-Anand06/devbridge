import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { isAppError } from "@/lib/errors/app-error";
import { getGithubProviderOAuthConfig } from "@/server/providers/github/oauth-config";
import {
  createCodeChallenge,
  createGithubProviderOAuthState,
  GITHUB_PROVIDER_STATE_COOKIE,
  sealGithubProviderOAuthState,
} from "@/server/providers/github/oauth-state";
import { generateRequestId } from "@/server/http/request-context";
import { resolveDashboardTenant } from "@/server/tenant/dashboard-tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const requestId = generateRequestId();
  const url = new URL(request.url);
  const workspaceSlug = url.searchParams.get("workspace") ?? "";

  try {
    const tenant = await resolveDashboardTenant(workspaceSlug, requestId);
    const config = getGithubProviderOAuthConfig(requestId);
    const state = createGithubProviderOAuthState(tenant.workspace.slug);
    const authorizationUrl = new URL("https://github.com/login/oauth/authorize");

    authorizationUrl.searchParams.set("client_id", config.clientId);
    authorizationUrl.searchParams.set("redirect_uri", config.redirectUri);
    authorizationUrl.searchParams.set("scope", config.scope);
    authorizationUrl.searchParams.set("state", state.state);
    authorizationUrl.searchParams.set("code_challenge", createCodeChallenge(state.codeVerifier));
    authorizationUrl.searchParams.set("code_challenge_method", "S256");
    authorizationUrl.searchParams.set("allow_signup", "false");

    const cookieStore = await cookies();
    cookieStore.set({
      name: GITHUB_PROVIDER_STATE_COOKIE,
      value: sealGithubProviderOAuthState(state, requestId),
      httpOnly: true,
      sameSite: "lax",
      secure: url.protocol === "https:",
      path: "/",
      maxAge: 10 * 60,
    });

    return NextResponse.redirect(authorizationUrl);
  } catch (error) {
    if (isAppError(error) && error.code === "AUTH_REQUIRED") {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("callbackUrl", `/w/${workspaceSlug || "devbridge"}/providers`);
      return NextResponse.redirect(loginUrl);
    }

    const providersUrl = new URL(`/w/${workspaceSlug || "devbridge"}/providers`, request.url);
    providersUrl.searchParams.set("github_oauth", "error");
    providersUrl.searchParams.set("code", isAppError(error) ? error.code : "INTERNAL_ERROR");
    return NextResponse.redirect(providersUrl);
  }
}
