import "server-only";

import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import {
  candidateAuditExportTokenDigests,
  generateAuditExportToken,
  isWellFormedAuditExportToken,
} from "@/server/security/audit-export-tokens";
import { assertActiveTenant, type TenantContext } from "@/server/tenant/context";

const MAX_EXPORT_EVENTS = 2_000;
const MAX_EXPORT_RANGE_MS = 31 * 24 * 60 * 60 * 1_000;
const EXPORT_TTL_MS = 15 * 60 * 1_000;
const EVENT_TYPE_PATTERN = /^[a-z][a-z0-9_.-]{0,79}$/;

export type AuditExportFilterInput = {
  eventType?: string;
  fromDate?: string;
  toDate?: string;
};

type NormalizedFilter = {
  eventType: string | null;
  fromAt: Date | null;
  toAt: Date | null;
};

export async function requestAuditExportForTenant(
  ctx: TenantContext,
  input: AuditExportFilterInput,
): Promise<{ rawToken: string; expiresAt: string; exportId: string }> {
  assertActiveTenant(ctx);
  const filter = normalizeFilter(input, ctx.requestId);
  const generated = generateAuditExportToken();
  const expiresAt = new Date(Date.now() + EXPORT_TTL_MS);

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
      await assertLiveOwner(tx, ctx);

      const auditExport = await tx.auditExport.create({
        data: {
          workspaceId: ctx.workspaceId,
          requestedByUserId: ctx.actorUserId!,
          requestId: ctx.requestId,
          eventTypeFilter: filter.eventType,
          fromAt: filter.fromAt,
          toAt: filter.toAt,
          tokenDigest: generated.digest,
          pepperVersion: generated.pepperVersion,
          expiresAt,
        },
        select: { id: true },
      });

      await appendAuditEvent(tx, ctx, "audit_export.requested", {
        audit_export_id: auditExport.id,
        event_type_filter: filter.eventType,
        from_at: filter.fromAt?.toISOString() ?? null,
        to_at: filter.toAt?.toISOString() ?? null,
        expires_at: expiresAt.toISOString(),
        maximum_events: MAX_EXPORT_EVENTS,
      });

      return {
        rawToken: generated.rawToken,
        expiresAt: expiresAt.toISOString(),
        exportId: auditExport.id,
      };
    });
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "authorization",
      cause,
    });
  }
}

export async function consumeAuditExportForTenant(
  ctx: TenantContext,
  rawToken: string,
): Promise<{ csv: string; filename: string }> {
  assertActiveTenant(ctx);
  if (!isWellFormedAuditExportToken(rawToken)) {
    throw new AppError({ code: "NOT_FOUND", requestId: ctx.requestId, stage: "authorization" });
  }

  const candidates = candidateAuditExportTokenDigests(rawToken);
  const now = new Date();

  try {
    return await runSerializableTransactionWithRetry(ctx, async (tx) => {
      await assertLiveOwner(tx, ctx);

      const auditExport = await tx.auditExport.findFirst({
        where: {
          workspaceId: ctx.workspaceId,
          requestedByUserId: ctx.actorUserId!,
          downloadedAt: null,
          expiresAt: { gt: now },
          OR: candidates.map((candidate) => ({
            tokenDigest: candidate.digest,
            pepperVersion: candidate.pepperVersion,
          })),
        },
        select: {
          id: true,
          eventTypeFilter: true,
          fromAt: true,
          toAt: true,
        },
      });

      if (!auditExport) {
        throw new AppError({ code: "NOT_FOUND", requestId: ctx.requestId, stage: "authorization" });
      }

      const claimed = await tx.auditExport.updateMany({
        where: { id: auditExport.id, workspaceId: ctx.workspaceId, downloadedAt: null, expiresAt: { gt: now } },
        data: { downloadedAt: now },
      });

      if (claimed.count !== 1) {
        throw new AppError({ code: "CONFLICT", requestId: ctx.requestId, stage: "authorization" });
      }

      const events = await tx.auditEvent.findMany({
        where: {
          workspaceId: ctx.workspaceId,
          ...(auditExport.eventTypeFilter ? { eventType: auditExport.eventTypeFilter } : {}),
          ...(auditExport.fromAt || auditExport.toAt
            ? {
                createdAt: {
                  ...(auditExport.fromAt ? { gte: auditExport.fromAt } : {}),
                  ...(auditExport.toAt ? { lte: auditExport.toAt } : {}),
                },
              }
            : {}),
        },
        orderBy: { sequenceNumber: "asc" },
        take: MAX_EXPORT_EVENTS,
        select: {
          sequenceNumber: true,
          eventType: true,
          actorType: true,
          safePayload: true,
          previousHash: true,
          eventHash: true,
          createdAt: true,
        },
      });

      await appendAuditEvent(tx, ctx, "audit_export.downloaded", {
        audit_export_id: auditExport.id,
        event_count: events.length,
        maximum_events: MAX_EXPORT_EVENTS,
      });

      return {
        csv: buildAuditExportCsv(events),
        filename: `devbridge-audit-${safeDateStamp(now)}.csv`,
      };
    });
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "authorization",
      cause,
    });
  }
}

function normalizeFilter(input: AuditExportFilterInput, requestId: string): NormalizedFilter {
  const eventType = input.eventType?.trim() || null;
  if (eventType && !EVENT_TYPE_PATTERN.test(eventType)) invalidField("event_type", requestId);

  const fromAt = parseDateStart(input.fromDate, "from_date", requestId);
  const toAt = parseDateEnd(input.toDate, "to_date", requestId);
  if (fromAt && toAt && fromAt > toAt) invalidField("date_range", requestId);
  if (fromAt && toAt && toAt.getTime() - fromAt.getTime() > MAX_EXPORT_RANGE_MS) {
    invalidField("date_range", requestId);
  }

  return { eventType, fromAt, toAt };
}

function parseDateStart(value: string | undefined, field: string, requestId: string) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) invalidField(field, requestId);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) invalidField(field, requestId);
  return parsed;
}

function parseDateEnd(value: string | undefined, field: string, requestId: string) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) invalidField(field, requestId);
  const parsed = new Date(`${value}T23:59:59.999Z`);
  if (Number.isNaN(parsed.getTime())) invalidField(field, requestId);
  return parsed;
}

function invalidField(field: string, requestId: string): never {
  throw new AppError({
    code: "INVALID_REQUEST",
    requestId,
    stage: "validation",
    safeDetails: { field },
  });
}

async function assertLiveOwner(tx: Prisma.TransactionClient, ctx: TenantContext) {
  if (!ctx.actorUserId || !ctx.membershipId) {
    throw new AppError({ code: "ACCESS_DENIED", requestId: ctx.requestId, stage: "authorization" });
  }

  const membership = await tx.workspaceMember.findFirst({
    where: {
      id: ctx.membershipId,
      workspaceId: ctx.workspaceId,
      userId: ctx.actorUserId,
      status: "active",
      role: "OWNER",
    },
    select: { workspace: { select: { status: true } } },
  });

  if (!membership || membership.workspace.status !== "active") {
    throw new AppError({ code: "ACCESS_DENIED", requestId: ctx.requestId, stage: "authorization" });
  }
}

function buildAuditExportCsv(
  events: Array<{
    sequenceNumber: bigint;
    eventType: string;
    actorType: string;
    safePayload: Prisma.JsonValue;
    previousHash: string | null;
    eventHash: string;
    createdAt: Date;
  }>,
) {
  const rows = [
    [
      "sequence_number",
      "event_type",
      "actor_type",
      "safe_payload_json",
      "previous_hash",
      "event_hash",
      "created_at",
    ],
    ...events.map((event) => [
      event.sequenceNumber.toString(),
      event.eventType,
      event.actorType,
      JSON.stringify(sanitizePayload(event.safePayload)),
      event.previousHash ?? "",
      event.eventHash,
      event.createdAt.toISOString(),
    ]),
  ];

  return rows.map((row) => row.map(escapeCsv).join(",")).join("\r\n");
}

function sanitizePayload(value: Prisma.JsonValue, depth = 0): Prisma.JsonValue {
  if (depth > 6) return "[truncated]";
  if (typeof value === "string") return value.slice(0, 512);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizePayload(item, depth + 1));

  const result: Record<string, Prisma.JsonValue> = {};
  for (const [key, nested] of Object.entries(value)) {
    if (/(token|secret|password|authorization|cookie|credential)/i.test(key)) {
      result[key] = "[redacted]";
    } else {
      result[key] = sanitizePayload(nested ?? null, depth + 1);
    }
  }
  return result;
}

function escapeCsv(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

function safeDateStamp(value: Date) {
  return value.toISOString().slice(0, 10);
}

async function appendAuditEvent(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  eventType: string,
  safePayload: Prisma.InputJsonValue,
) {
  const previous = await tx.auditEvent.findFirst({
    where: { workspaceId: ctx.workspaceId },
    orderBy: { sequenceNumber: "desc" },
    select: { sequenceNumber: true, eventHash: true },
  });
  const sequenceNumber = (previous?.sequenceNumber ?? 0n) + 1n;
  const previousHash = previous?.eventHash ?? null;
  const canonical = JSON.stringify({
    workspaceId: ctx.workspaceId,
    sequenceNumber: sequenceNumber.toString(),
    eventType,
    actorType: ctx.actorType,
    actorUserId: ctx.actorUserId,
    safePayload,
    previousHash,
  });

  await tx.auditEvent.create({
    data: {
      workspaceId: ctx.workspaceId,
      sequenceNumber,
      eventType,
      actorType: ctx.actorType,
      actorUserId: ctx.actorUserId,
      safePayload,
      previousHash,
      eventHash: createHash("sha256").update(canonical).digest("hex"),
    },
  });
}

async function runSerializableTransactionWithRetry<T>(
  ctx: TenantContext,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await getPrisma().$transaction(operation, { isolationLevel: "Serializable" });
    } catch (cause) {
      if (!isSerializableWriteConflict(cause) || attempt === 3) throw cause;
      await sleep(serializableRetryDelayMs(attempt, ctx.requestId));
    }
  }
  throw new AppError({ code: "DATABASE_UNAVAILABLE", requestId: ctx.requestId, stage: "authorization" });
}

function isSerializableWriteConflict(cause: unknown) {
  return cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2034";
}

function serializableRetryDelayMs(attempt: number, requestId: string) {
  const hash = createHash("sha256").update(`${requestId}:${attempt}`).digest();
  return Math.min(attempt === 1 ? 50 : 150, 10 + (hash[0] ?? 0));
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
