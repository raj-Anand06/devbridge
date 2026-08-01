import "server-only";

import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";
import { assertActiveTenant, type TenantContext } from "@/server/tenant/context";

const MAX_EVENTS_PER_VERIFICATION = 500;

export type AuditVerificationSummary = {
  id: string;
  status: "verified" | "partial_verified" | "mismatch";
  eventsChecked: number;
  firstSequence: string | null;
  lastSequence: string | null;
  endingHashPrefix: string | null;
  mismatchSequence: string | null;
  verifiedAt: string;
};

export async function getLatestAuditVerificationForTenant(
  ctx: TenantContext,
): Promise<AuditVerificationSummary | null> {
  try {
    const row = await getPrisma().auditVerification.findFirst({
      where: { workspaceId: ctx.workspaceId },
      orderBy: { verifiedAt: "desc" },
    });
    return row ? toSummary(row) : null;
  } catch (cause) {
    throw new AppError({ code: "DATABASE_UNAVAILABLE", requestId: ctx.requestId, stage: "authorization", cause });
  }
}

export async function verifyAuditChainForTenant(
  ctx: TenantContext,
): Promise<AuditVerificationSummary> {
  assertActiveTenant(ctx);

  try {
    return await getPrisma().$transaction(async (tx) => {
      await assertLiveAuditVerifier(tx, ctx);
      const totalEvents = await tx.auditEvent.count({ where: { workspaceId: ctx.workspaceId } });
      const newestFirst = await tx.auditEvent.findMany({
        where: { workspaceId: ctx.workspaceId },
        orderBy: { sequenceNumber: "desc" },
        take: MAX_EVENTS_PER_VERIFICATION,
        select: { sequenceNumber: true, previousHash: true, eventHash: true },
      });
      const events = newestFirst.reverse();
      const first = events[0] ?? null;
      const predecessor = first && first.sequenceNumber > 1n
        ? await tx.auditEvent.findUnique({
            where: { workspaceId_sequenceNumber: { workspaceId: ctx.workspaceId, sequenceNumber: first.sequenceNumber - 1n } },
            select: { eventHash: true },
          })
        : null;

      let mismatchSequence: bigint | null = null;
      let expectedSequence = first?.sequenceNumber ?? null;
      let previousHash = predecessor?.eventHash ?? null;

      for (const event of events) {
        if (expectedSequence === null || event.sequenceNumber !== expectedSequence || event.previousHash !== previousHash) {
          mismatchSequence = event.sequenceNumber;
          break;
        }
        previousHash = event.eventHash;
        expectedSequence += 1n;
      }

      if (first && first.sequenceNumber > 1n && !predecessor) {
        mismatchSequence = first.sequenceNumber;
      }

      const status = mismatchSequence
        ? "mismatch"
        : totalEvents > MAX_EVENTS_PER_VERIFICATION
          ? "partial_verified"
          : "verified";
      const verification = await tx.auditVerification.create({
        data: {
          workspaceId: ctx.workspaceId,
          requestedByUserId: ctx.actorUserId!,
          status,
          firstSequence: first?.sequenceNumber ?? null,
          lastSequence: events.at(-1)?.sequenceNumber ?? null,
          eventsChecked: events.length,
          endingHash: events.at(-1)?.eventHash ?? null,
          mismatchSequence,
        },
      });

      if (!mismatchSequence) {
        await appendAuditEvent(tx, ctx, "audit_verification.completed", {
          verification_id: verification.id,
          status,
          events_checked: events.length,
          first_sequence: first?.sequenceNumber.toString() ?? null,
          last_sequence: events.at(-1)?.sequenceNumber.toString() ?? null,
          maximum_events: MAX_EVENTS_PER_VERIFICATION,
        });
      }

      return toSummary(verification);
    }, { isolationLevel: "Serializable" });
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({ code: "DATABASE_UNAVAILABLE", requestId: ctx.requestId, stage: "authorization", cause });
  }
}

function toSummary(row: {
  id: string;
  status: string;
  eventsChecked: number;
  firstSequence: bigint | null;
  lastSequence: bigint | null;
  endingHash: string | null;
  mismatchSequence: bigint | null;
  verifiedAt: Date;
}): AuditVerificationSummary {
  return {
    id: row.id,
    status: row.status as AuditVerificationSummary["status"],
    eventsChecked: row.eventsChecked,
    firstSequence: row.firstSequence?.toString() ?? null,
    lastSequence: row.lastSequence?.toString() ?? null,
    endingHashPrefix: row.endingHash?.slice(0, 12) ?? null,
    mismatchSequence: row.mismatchSequence?.toString() ?? null,
    verifiedAt: row.verifiedAt.toISOString(),
  };
}

async function assertLiveAuditVerifier(tx: Prisma.TransactionClient, ctx: TenantContext) {
  if (!ctx.actorUserId || !ctx.membershipId) {
    throw new AppError({ code: "ACCESS_DENIED", requestId: ctx.requestId, stage: "authorization" });
  }
  const membership = await tx.workspaceMember.findFirst({
    where: {
      id: ctx.membershipId,
      workspaceId: ctx.workspaceId,
      userId: ctx.actorUserId,
      status: "active",
      role: { in: ["OWNER", "ADMIN"] },
      workspace: { status: "active" },
    },
    select: { id: true },
  });
  if (!membership) {
    throw new AppError({ code: "ACCESS_DENIED", requestId: ctx.requestId, stage: "authorization" });
  }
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
