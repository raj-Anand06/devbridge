import "server-only";

import { randomBytes } from "node:crypto";

import { getRuntimeEnv } from "@/lib/env";
import { constantTimeEqualHex, hmacSha256Hex } from "./hmac";

const TOKEN_PREFIX = "devbridge_mcp";
const MAX_MCP_TOKEN_LENGTH = 256;

export type GeneratedMcpToken = {
  rawToken: string;
  prefix: string;
  digest: string;
  pepperVersion: number;
};

export function generateMcpToken(): GeneratedMcpToken {
  const secret = randomBytes(32).toString("base64url");
  const rawToken = `${TOKEN_PREFIX}_${secret}`;
  const { digest, pepperVersion } = digestMcpToken(rawToken);

  return {
    rawToken,
    prefix: rawToken.slice(0, 20),
    digest,
    pepperVersion,
  };
}

export function digestMcpToken(rawToken: string) {
  const env = getRuntimeEnv();
  const pepperVersion = env.DEVBRIDGE_ACTIVE_TOKEN_PEPPER_VERSION ?? 1;
  const pepper = getTokenPepper(pepperVersion);

  return {
    digest: hmacSha256Hex(pepper, rawToken),
    pepperVersion,
  };
}

export function isWellFormedMcpToken(rawToken: string) {
  return (
    rawToken.length <= MAX_MCP_TOKEN_LENGTH &&
    rawToken.startsWith(`${TOKEN_PREFIX}_`) &&
    rawToken.slice(TOKEN_PREFIX.length + 1).length >= 32
  );
}

export function candidateMcpTokenDigests(rawToken: string) {
  const env = getRuntimeEnv();
  const versions = new Set([1, env.DEVBRIDGE_ACTIVE_TOKEN_PEPPER_VERSION ?? 1]);

  return Array.from(versions).map((pepperVersion) => ({
    digest: hmacSha256Hex(getTokenPepper(pepperVersion), rawToken),
    pepperVersion,
  }));
}

export function verifyMcpTokenDigest(rawToken: string, expectedDigest: string, pepperVersion: number) {
  const digest = hmacSha256Hex(getTokenPepper(pepperVersion), rawToken);
  return constantTimeEqualHex(digest, expectedDigest);
}

function getTokenPepper(version: number) {
  const env = getRuntimeEnv();
  const pepper = version === 1 ? env.DEVBRIDGE_TOKEN_PEPPER_V1 : undefined;
  if (!pepper) {
    throw new Error(`Token pepper version ${version} is not configured.`);
  }

  return pepper;
}
