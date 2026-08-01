-- CreateEnum
CREATE TYPE "AuditVerificationStatus" AS ENUM ('verified', 'partial_verified', 'mismatch');

-- CreateTable
CREATE TABLE "AuditVerification" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "status" "AuditVerificationStatus" NOT NULL,
    "firstSequence" BIGINT,
    "lastSequence" BIGINT,
    "eventsChecked" INTEGER NOT NULL,
    "endingHash" TEXT,
    "mismatchSequence" BIGINT,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditVerification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuditVerification_workspaceId_verifiedAt_idx" ON "AuditVerification"("workspaceId", "verifiedAt");

-- AddForeignKey
ALTER TABLE "AuditVerification" ADD CONSTRAINT "AuditVerification_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
