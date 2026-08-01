import "server-only";

import { randomBytes } from "node:crypto";

import { getRuntimeEnv } from "@/lib/env";
import { constantTimeEqualHex, hmacSha256Hex } from "./hmac";

const PREFIX = "devbridge_audit_export";

export function generateAuditExportToken() {
  const rawToken = `${PREFIX}_${randomBytes(32).toString("base64url")}`;
  const { digest, pepperVersion } = digestAuditExportToken(rawToken);

  return { rawToken, digest, pepperVersion };
}

export function candidateAuditExportTokenDigests(rawToken: string) {
  const env = getRuntimeEnv();
  const versions = new Set([1, env.DEVBRIDGE_ACTIVE_TOKEN_PEPPER_VERSION ?? 1]);

  return Array.from(versions).map((pepperVersion) => ({
    digest: hmacSha256Hex(getTokenPepper(pepperVersion), rawToken),
    pepperVersion,
  }));
}

export function verifyAuditExportToken(rawToken: string, expectedDigest: string, pepperVersion: number) {
  const digest = hmacSha256Hex(getTokenPepper(pepperVersion), rawToken);
  return constantTimeEqualHex(digest, expectedDigest);
}

export function isWellFormedAuditExportToken(rawToken: string) {
  return (
    rawToken.length <= 256 &&
    rawToken.startsWith(`${PREFIX}_`) &&
    rawToken.slice(PREFIX.length + 1).length >= 32
  );
}

function digestAuditExportToken(rawToken: string) {
  const env = getRuntimeEnv();
  const pepperVersion = env.DEVBRIDGE_ACTIVE_TOKEN_PEPPER_VERSION ?? 1;

  return {
    digest: hmacSha256Hex(getTokenPepper(pepperVersion), rawToken),
    pepperVersion,
  };
}

function getTokenPepper(version: number) {
  const env = getRuntimeEnv();
  const pepper = version === 1 ? env.DEVBRIDGE_TOKEN_PEPPER_V1 : undefined;
  if (!pepper) {
    throw new Error(`Token pepper version ${version} is not configured.`);
  }

  return pepper;
}
