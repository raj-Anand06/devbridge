-- CreateTable
CREATE TABLE "AuditExport" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "eventTypeFilter" TEXT,
    "fromAt" TIMESTAMP(3),
    "toAt" TIMESTAMP(3),
    "tokenDigest" TEXT NOT NULL,
    "pepperVersion" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "downloadedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditExport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AuditExport_tokenDigest_key" ON "AuditExport"("tokenDigest");

-- CreateIndex
CREATE INDEX "AuditExport_workspaceId_requestedByUserId_createdAt_idx" ON "AuditExport"("workspaceId", "requestedByUserId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditExport_workspaceId_expiresAt_idx" ON "AuditExport"("workspaceId", "expiresAt");

-- AddForeignKey
ALTER TABLE "AuditExport" ADD CONSTRAINT "AuditExport_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
