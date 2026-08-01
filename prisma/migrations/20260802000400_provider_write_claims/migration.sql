-- A durable claim is recorded before a provider-changing adapter can be called.
-- It is deliberately distinct from providerBoundaryAt: a crash after claiming
-- but before a confirmed outcome must be reconciled, never replayed.
ALTER TABLE "ExecutionRecord"
ADD COLUMN "providerClaimedAt" TIMESTAMP(3);

CREATE INDEX "ExecutionRecord_workspaceId_providerClaimedAt_idx"
ON "ExecutionRecord"("workspaceId", "providerClaimedAt");
