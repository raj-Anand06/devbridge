import "server-only";

import { z } from "zod";

import { AppError } from "@/lib/errors/app-error";

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().min(1),
  scope: z.string().optional().default(""),
});

const userResponseSchema = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1).max(100),
  html_url: z.string().url().optional(),
});

export type GithubOAuthToken = {
  accessToken: string;
  tokenType: string;
  scopes: string[];
};

export type GithubAuthenticatedUser = {
  id: number;
  login: string;
  htmlUrl?: string;
};

export async function exchangeGithubCodeForToken(input: {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  requestId: string;
}): Promise<GithubOAuthToken> {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new AppError({
      code: "CONFIGURATION_INVALID",
      requestId: input.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
        status: response.status,
      },
    });
  }

  const parsed = tokenResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new AppError({
      code: "CONFIGURATION_INVALID",
      requestId: input.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
        reason: "invalid_token_response",
      },
      cause: parsed.error,
    });
  }

  return {
    accessToken: parsed.data.access_token,
    tokenType: parsed.data.token_type,
    scopes: parsed.data.scope
      .split(",")
      .map((scope) => scope.trim())
      .filter(Boolean),
  };
}

export async function getGithubAuthenticatedUser(input: {
  accessToken: string;
  requestId: string;
}): Promise<GithubAuthenticatedUser> {
  const response = await fetch("https://api.github.com/user", {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${input.accessToken}`,
      "x-github-api-version": "2022-11-28",
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new AppError({
      code: "ACCESS_DENIED",
      requestId: input.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
        status: response.status,
      },
    });
  }

  const parsed = userResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new AppError({
      code: "CONFIGURATION_INVALID",
      requestId: input.requestId,
      stage: "provider_call",
      safeDetails: {
        provider: "github",
        reason: "invalid_user_response",
      },
      cause: parsed.error,
    });
  }

  return {
    id: parsed.data.id,
    login: parsed.data.login,
    htmlUrl: parsed.data.html_url,
  };
}
