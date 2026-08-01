import "server-only";

import { z } from "zod";

const environmentSchema = z.enum(["development", "preview", "production"]);

const optionalHttpsUrl = z
  .string()
  .trim()
  .url()
  .refine((value) => value.startsWith("https://") || value.startsWith("http://localhost"), {
    message: "must be HTTPS outside localhost",
  })
  .optional()
  .or(z.literal(""));

const runtimeEnvSchema = z.object({
  DEVBRIDGE_ENVIRONMENT: environmentSchema.default("development"),
  DEVBRIDGE_SERVICE_VERSION: z.string().trim().min(1).optional().or(z.literal("")),
  NEXT_PUBLIC_APP_URL: optionalHttpsUrl,
  ALLOWED_HOSTS: z.string().optional().or(z.literal("")),
  ALLOWED_ORIGINS: z.string().optional().or(z.literal("")),
  DATABASE_URL: z.string().trim().min(1).optional().or(z.literal("")),
  UPSTASH_REDIS_REST_URL: optionalHttpsUrl,
  UPSTASH_REDIS_REST_TOKEN: z.string().trim().min(1).optional().or(z.literal("")),
  GITHUB_LOGIN_CLIENT_ID: z.string().trim().min(1).optional().or(z.literal("")),
  GITHUB_LOGIN_CLIENT_SECRET: z.string().trim().min(1).optional().or(z.literal("")),
  GITHUB_LOGIN_CALLBACK_URL: optionalHttpsUrl,
  GITHUB_PROVIDER_CLIENT_ID: z.string().trim().min(1).optional().or(z.literal("")),
  GITHUB_PROVIDER_CLIENT_SECRET: z.string().trim().min(1).optional().or(z.literal("")),
  GITHUB_PROVIDER_CALLBACK_URL: optionalHttpsUrl,
  NEXTAUTH_SECRET: z.string().trim().min(1).optional().or(z.literal("")),
  NEXTAUTH_URL: optionalHttpsUrl,
  DEVBRIDGE_ACTIVE_ENCRYPTION_KEY_VERSION: z.coerce.number().int().positive().optional(),
  DEVBRIDGE_ENCRYPTION_KEY_V1: z.string().trim().min(1).optional().or(z.literal("")),
  DEVBRIDGE_ACTIVE_TOKEN_PEPPER_VERSION: z.coerce.number().int().positive().optional(),
  DEVBRIDGE_TOKEN_PEPPER_V1: z.string().trim().min(1).optional().or(z.literal("")),
  DEVBRIDGE_ACTIVE_AUTH_IDENTITY_PEPPER_VERSION: z.coerce.number().int().positive().optional(),
  DEVBRIDGE_AUTH_IDENTITY_PEPPER_V1: z.string().trim().min(1).optional().or(z.literal("")),
  DEVBRIDGE_ACTIVE_RATELIMIT_PEPPER_VERSION: z.coerce.number().int().positive().optional(),
  DEVBRIDGE_RATELIMIT_PEPPER_V1: z.string().trim().min(1).optional().or(z.literal("")),
  SENTRY_RELEASE: z.string().trim().min(1).optional().or(z.literal("")),
});

export type RuntimeEnv = z.infer<typeof runtimeEnvSchema>;

export type SafeEnvIssue = {
  name: string;
  reason: string;
};

let cachedEnv: RuntimeEnv | null = null;

export function getRuntimeEnv(): RuntimeEnv {
  if (cachedEnv) return cachedEnv;

  const parsed = runtimeEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      name: String(issue.path[0] ?? "unknown"),
      reason: issue.message,
    }));
    throw new ConfigurationError(issues);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

export function inspectRuntimeEnv(): {
  ok: boolean;
  env?: RuntimeEnv;
  issues: SafeEnvIssue[];
} {
  const parsed = runtimeEnvSchema.safeParse(process.env);
  if (parsed.success) {
    return { ok: true, env: parsed.data, issues: [] };
  }

  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => ({
      name: String(issue.path[0] ?? "unknown"),
      reason: issue.message,
    })),
  };
}

export class ConfigurationError extends Error {
  readonly issues: SafeEnvIssue[];

  constructor(issues: SafeEnvIssue[]) {
    super("Runtime configuration is invalid.");
    this.name = "ConfigurationError";
    this.issues = issues;
  }
}
