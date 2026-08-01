import "server-only";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import type { TenantContext } from "@/server/tenant/context";

export type AuditEventSummary = {
  id: string;
  sequenceNumber: string;
  eventType: string;
  actorType: string;
  actorUserId: string | null;
  safePayload: unknown;
  previousHashPrefix: string | null;
  eventHashPrefix: string;
  createdAt: string;
};

export async function listAuditEventsForTenant(
  ctx: TenantContext,
): Promise<AuditEventSummary[]> {
  try {
    const rows = await getPrisma().auditEvent.findMany({
      where: {
        workspaceId: ctx.workspaceId,
      },
      orderBy: {
        sequenceNumber: "desc",
      },
      take: 100,
      select: {
        id: true,
        sequenceNumber: true,
        eventType: true,
        actorType: true,
        actorUserId: true,
        safePayload: true,
        previousHash: true,
        eventHash: true,
        createdAt: true,
      },
    });

    return rows.map((row) => ({
      id: row.id,
      sequenceNumber: row.sequenceNumber.toString(),
      eventType: row.eventType,
      actorType: row.actorType,
      actorUserId: row.actorUserId,
      safePayload: row.safePayload,
      previousHashPrefix: row.previousHash ? row.previousHash.slice(0, 12) : null,
      eventHashPrefix: row.eventHash.slice(0, 12),
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (cause) {
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId: ctx.requestId,
      stage: "validation",
      cause,
    });
  }
}
