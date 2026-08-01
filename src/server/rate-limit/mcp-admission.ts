import "server-only";

import { Ratelimit } from "@upstash/ratelimit";

import { AppError } from "@/lib/errors/app-error";
import { getRuntimeEnv } from "@/lib/env";
import { getRedis, isRedisConfigured } from "@/server/redis/client";
import type { TenantContext } from "@/server/tenant/context";

const WINDOW_MS = 60_000;
const TOKEN_REQUESTS_PER_WINDOW = 60;
const WORKSPACE_REQUESTS_PER_WINDOW = 600;

type LocalWindow = { count: number; resetAt: number };

const localWindows = new Map<string, LocalWindow>();
let tokenLimiter: Ratelimit | null = null;
let workspaceLimiter: Ratelimit | null = null;

/**
 * Enforces distributed admission control for authenticated MCP calls. Preview
 * and Production fail closed when Redis is absent or unavailable. Development
 * has an explicitly in-memory, process-local fallback so local iteration does
 * not silently depend on a shared production control plane.
 */
export async function enforceMcpAdmissionRateLimit(ctx: TenantContext) {
  if (!ctx.mcpTokenId) return;

  if (!isRedisConfigured()) {
    if (getRuntimeEnv().DEVBRIDGE_ENVIRONMENT === "development") {
      enforceLocalWindow(`token:${ctx.mcpTokenId}`, TOKEN_REQUESTS_PER_WINDOW, ctx);
      enforceLocalWindow(`workspace:${ctx.workspaceId}`, WORKSPACE_REQUESTS_PER_WINDOW, ctx);
      return;
    }

    throw rateLimitServiceUnavailable(ctx);
  }

  try {
    const [tokenResult, workspaceResult] = await Promise.all([
      getTokenLimiter().limit(ctx.mcpTokenId),
      getWorkspaceLimiter().limit(ctx.workspaceId),
    ]);

    const rejected = !tokenResult.success ? tokenResult : !workspaceResult.success ? workspaceResult : null;
    if (rejected) {
      throw new AppError({
        code: "RATE_LIMITED",
        requestId: ctx.requestId,
        stage: "rate_limit",
        safeDetails: {
          retry_after_ms: Math.max(0, rejected.reset - Date.now()),
        },
      });
    }
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw rateLimitServiceUnavailable(ctx, cause);
  }
}

function getTokenLimiter() {
  if (!tokenLimiter) {
    tokenLimiter = new Ratelimit({
      redis: getRedis(),
      limiter: Ratelimit.slidingWindow(TOKEN_REQUESTS_PER_WINDOW, "60 s"),
      prefix: "devbridge:rate_limit:mcp_token:v1",
      analytics: false,
    });
  }
  return tokenLimiter;
}

function getWorkspaceLimiter() {
  if (!workspaceLimiter) {
    workspaceLimiter = new Ratelimit({
      redis: getRedis(),
      limiter: Ratelimit.slidingWindow(WORKSPACE_REQUESTS_PER_WINDOW, "60 s"),
      prefix: "devbridge:rate_limit:mcp_workspace:v1",
      analytics: false,
    });
  }
  return workspaceLimiter;
}

function enforceLocalWindow(key: string, limit: number, ctx: TenantContext) {
  const now = Date.now();
  const existing = localWindows.get(key);
  const window = !existing || existing.resetAt <= now
    ? { count: 0, resetAt: now + WINDOW_MS }
    : existing;
  window.count += 1;
  localWindows.set(key, window);

  if (window.count > limit) {
    throw new AppError({
      code: "RATE_LIMITED",
      requestId: ctx.requestId,
      stage: "rate_limit",
      safeDetails: {
        retry_after_ms: window.resetAt - now,
      },
    });
  }
}

function rateLimitServiceUnavailable(ctx: TenantContext, cause?: unknown) {
  return new AppError({
    code: "RATE_LIMIT_SERVICE_UNAVAILABLE",
    requestId: ctx.requestId,
    stage: "rate_limit",
    cause,
  });
}
