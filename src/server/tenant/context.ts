import { AppError } from "@/lib/errors/app-error";

export type WorkspaceRole = "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";
export type WorkspaceStatus = "active" | "archived" | "deletion_requested" | "deleting" | "deleted";

export type TenantContext = {
  workspaceId: string;
  actorUserId?: string;
  membershipId?: string;
  role?: WorkspaceRole;
  workspaceStatus: WorkspaceStatus;
  policyVersion: number;
  requestId: string;
  actorType: "user" | "service";
  authSource: "dashboard" | "mcp" | "webhook" | "system";
  sessionId?: string;
  mcpTokenId?: string;
  serviceIdentity?: string;
};

export function assertActiveTenant(ctx: TenantContext) {
  if (ctx.workspaceStatus !== "active") {
    throw new AppError({
      code: "WORKSPACE_INACTIVE",
      requestId: ctx.requestId,
      stage: "authorization",
    });
  }
}
