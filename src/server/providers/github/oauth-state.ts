import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { AppError } from "@/lib/errors/app-error";
import { getRuntimeEnv } from "@/lib/env";
import { constantTimeEqualHex, hmacSha256Hex } from "@/server/security/hmac";

const STATE_BYTES = 32;
const CODE_VERIFIER_BYTES = 48;
const STATE_TTL_MS = 10 * 60 * 1000;

export const GITHUB_PROVIDER_STATE_COOKIE = "devbridge_github_provider_oauth";

export type GithubProviderOAuthState = {
  state: string;
  codeVerifier: string;
  workspaceSlug: string;
  createdAt: number;
  expiresAt: number;
};

export function createGithubProviderOAuthState(workspaceSlug: string): GithubProviderOAuthState {
  const now = Date.now();

  return {
    state: randomBytes(STATE_BYTES).toString("base64url"),
    codeVerifier: randomBytes(CODE_VERIFIER_BYTES).toString("base64url"),
    workspaceSlug,
    createdAt: now,
    expiresAt: now + STATE_TTL_MS,
  };
}

export function createCodeChallenge(codeVerifier: string) {
  return createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
}

export function sealGithubProviderOAuthState(state: GithubProviderOAuthState, requestId: string) {
  const payload = Buffer.from(JSON.stringify(state), "utf8").toString("base64url");
  const signature = hmacSha256Hex(getStateSigningSecret(requestId), payload);

  return `${payload}.${signature}`;
}

export function unsealGithubProviderOAuthState(
  sealed: string | undefined,
  requestId: string,
): GithubProviderOAuthState {
  if (!sealed) {
    throw invalidState(requestId);
  }

  const [payload, signature] = sealed.split(".");
  if (!payload || !signature) {
    throw invalidState(requestId);
  }

  const expectedSignature = hmacSha256Hex(getStateSigningSecret(requestId), payload);
  if (!constantTimeEqualHex(signature, expectedSignature)) {
    throw invalidState(requestId);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch (cause) {
    throw invalidState(requestId, cause);
  }

  if (!isGithubProviderOAuthState(parsed) || parsed.expiresAt < Date.now()) {
    throw invalidState(requestId);
  }

  return parsed;
}

function getStateSigningSecret(requestId: string) {
  const env = getRuntimeEnv();
  const secret = env.DEVBRIDGE_AUTH_IDENTITY_PEPPER_V1 || env.NEXTAUTH_SECRET;

  if (!secret) {
    throw new AppError({
      code: "CONFIGURATION_INVALID",
      requestId,
      stage: "validation",
      safeDetails: {
        setting: "oauth_state_secret",
      },
    });
  }

  return secret;
}

function isGithubProviderOAuthState(value: unknown): value is GithubProviderOAuthState {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.state === "string" &&
    typeof candidate.codeVerifier === "string" &&
    typeof candidate.workspaceSlug === "string" &&
    typeof candidate.createdAt === "number" &&
    typeof candidate.expiresAt === "number"
  );
}

function invalidState(requestId: string, cause?: unknown) {
  return new AppError({
    code: "INVALID_REQUEST",
    requestId,
    stage: "authorization",
    safeDetails: {
      provider: "github",
      reason: "invalid_oauth_state",
    },
    cause,
  });
}
