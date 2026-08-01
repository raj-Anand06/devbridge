import {
  DashboardPageHeader,
  EmptyState,
  SafePanel,
  StatusBadge,
} from "@/components/dashboard/page-frame";
import { generateRequestId } from "@/server/http/request-context";
import { listWorkspaceMembersForTenant } from "@/server/repositories/members";
import { listWorkspaceInvitationsForTenant } from "@/server/repositories/workspace-invitations";
import type { WorkspaceRole } from "@/server/tenant/context";
import { requireDashboardTenantForRoute } from "../../_lib/require-dashboard-tenant";
import {
  removeWorkspaceMemberAction,
  updateWorkspaceMemberRoleAction,
} from "./actions";
import { CreateInvitationForm } from "./create-invitation-form";
import { InvitationList } from "./invitation-list";

const ROLES: WorkspaceRole[] = ["OWNER", "ADMIN", "MEMBER", "VIEWER"];

export default async function MemberSettingsPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    member_action?: string;
    member_error?: string;
    request_id?: string;
  }>;
}>) {
  const { slug } = await params;
  const query = await searchParams;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const members = await listWorkspaceMembersForTenant(tenant.ctx);
  const invitations = await listWorkspaceInvitationsForTenant(tenant.ctx);
  const canManage = tenant.ctx.role === "OWNER" || tenant.ctx.role === "ADMIN";
  const activeOwnerCount = members.filter(
    (member) => member.status === "active" && member.role === "OWNER",
  ).length;
  const message = query.member_action
    ? `Member ${query.member_action.replace(/_/g, " ")}.`
    : query.member_error
      ? `Member change failed safely. Code: ${query.member_error}${
          query.request_id ? ` Request: ${query.request_id}` : ""
        }`
      : null;
  const invitationRoles =
    tenant.ctx.role === "OWNER"
      ? ["ADMIN", "MEMBER", "VIEWER"]
      : tenant.ctx.role === "ADMIN"
        ? ["MEMBER", "VIEWER"]
        : [];

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Settings"
        title="Members and roles"
        description="Role changes and removals are enforced by the server, audited, and prevented when they would leave the workspace without an active Owner."
        actionLabel="Invitations pending"
      />

      <SafePanel
        title="Workspace members"
        description="Names, roles, status, and membership versions are safe workspace metadata. Email addresses and identity hashes are never shown here."
      >
        {message ? (
          <div className="mb-5 rounded-2xl border border-border bg-background/60 p-4 text-sm text-muted-foreground">
            {message}
          </div>
        ) : null}

        {members.length === 0 ? (
          <EmptyState
            title="No members found"
            description="An active workspace must retain an Owner. Contact an administrator if this state appears unexpectedly."
          />
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-border">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <caption className="sr-only">Workspace members and roles</caption>
              <thead className="bg-background/70 text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Member
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Role
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Authorization version
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Added
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => {
                  const rowCanManage = canManage && canManageMember(tenant.ctx.role, member.role);
                  const lastOwner = member.status === "active" && member.role === "OWNER" && activeOwnerCount <= 1;
                  const disabled = member.status !== "active" || !rowCanManage || lastOwner;
                  const visibleRoles = allowedRolesFor(tenant.ctx.role, member.role);

                  return (
                    <tr key={member.id} className="border-t border-border align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium">{member.displayName}</div>
                        <div className="mt-1 font-mono text-xs text-muted-foreground">{member.id}</div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge>{member.role.toLowerCase()}</StatusBadge>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge>{member.status}</StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        v{member.authorizationVersion}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {new Date(member.createdAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <form
                            action={updateWorkspaceMemberRoleAction.bind(
                              null,
                              tenant.workspace.slug,
                            )}
                            className="flex items-center gap-2"
                          >
                            <input type="hidden" name="member_id" value={member.id} />
                            <label className="sr-only" htmlFor={`role-${member.id}`}>
                              Role for {member.displayName}
                            </label>
                            <select
                              id={`role-${member.id}`}
                              name="role"
                              defaultValue={member.role}
                              disabled={disabled}
                              className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {visibleRoles.map((role) => (
                                <option key={role} value={role}>
                                  {role.toLowerCase()}
                                </option>
                              ))}
                            </select>
                            <button
                              type="submit"
                              disabled={disabled}
                              className="rounded-full border border-border px-3 py-1.5 text-xs text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Save
                            </button>
                          </form>
                          <form
                            action={removeWorkspaceMemberAction.bind(null, tenant.workspace.slug)}
                          >
                            <input type="hidden" name="member_id" value={member.id} />
                            <button
                              type="submit"
                              disabled={disabled}
                              className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Remove
                            </button>
                          </form>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SafePanel>

      <SafePanel
        title="Invitations"
        description="Each invitation is a one-time capability link with a seven-day expiry. DevBridge stores only its digest and safe lifecycle metadata; email delivery is deliberately not enabled yet."
      >
        <CreateInvitationForm slug={tenant.workspace.slug} allowedRoles={invitationRoles} />
        <div className="mt-6 border-t border-border pt-6">
          <h3 className="font-medium">Invitation history</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            The capability link itself is never shown again after creation. Pending invitations can be revoked before acceptance.
          </p>
          <div className="mt-4">
            <InvitationList
              slug={tenant.workspace.slug}
              invitations={invitations}
              canRevoke={tenant.ctx.role === "OWNER" || tenant.ctx.role === "ADMIN"}
            />
          </div>
        </div>
      </SafePanel>
    </div>
  );
}

function canManageMember(actorRole: string | undefined, targetRole: WorkspaceRole) {
  if (actorRole === "OWNER") return true;
  return actorRole === "ADMIN" && (targetRole === "MEMBER" || targetRole === "VIEWER");
}

function allowedRolesFor(actorRole: string | undefined, currentRole: WorkspaceRole) {
  if (actorRole === "OWNER") return ROLES;
  if (actorRole === "ADMIN" && (currentRole === "MEMBER" || currentRole === "VIEWER")) {
    return ["MEMBER", "VIEWER"] as WorkspaceRole[];
  }
  return [currentRole];
}
