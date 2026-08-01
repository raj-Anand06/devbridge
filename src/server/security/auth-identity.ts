import "server-only";

import { getRuntimeEnv } from "@/lib/env";
import { hmacSha256Hex } from "./hmac";

export function hashAuthIdentitySubject(provider: string, providerSubject: string) {
  const env = getRuntimeEnv();
  const pepperVersion = env.DEVBRIDGE_ACTIVE_AUTH_IDENTITY_PEPPER_VERSION ?? 1;
  const pepper = getAuthIdentityPepper(pepperVersion);

  return {
    provider,
    subjectHash: hmacSha256Hex(pepper, `${provider}:${providerSubject}`),
    pepperVersion,
  };
}

function getAuthIdentityPepper(version: number) {
  const env = getRuntimeEnv();
  const pepper = version === 1 ? env.DEVBRIDGE_AUTH_IDENTITY_PEPPER_V1 : undefined;

  if (!pepper) {
    throw new Error(`Auth identity pepper version ${version} is not configured.`);
  }

  return pepper;
}
