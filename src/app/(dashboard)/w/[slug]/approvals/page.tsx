import {
  DashboardPageHeader,
  EmptyState,
  SafePanel,
  StatusBadge,
} from "@/components/dashboard/page-frame";
import { getRuntimeEnv } from "@/lib/env";
import { generateRequestId } from "@/server/http/request-context";
import { listApprovalRequestsForTenant } from "@/server/repositories/approvals";
import { requireDashboardTenantForRoute } from "../_lib/require-dashboard-tenant";
import { decideApprovalAction, devApproveAsSecondApproverAction } from "./actions";

export default async function ApprovalsPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    approval_decision?: string;
    approval_error?: string;
    request_id?: string;
  }>;
}>) {
  const { slug } = await params;
  const query = await searchParams;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const approvals = await listApprovalRequestsForTenant(tenant.ctx);
  const canDecide = tenant.ctx.role === "OWNER" || tenant.ctx.role === "ADMIN";
  const showDevSecondApprover =
    getRuntimeEnv().DEVBRIDGE_ENVIRONMENT === "development" && canDecide;
  const decisionMessage = query.approval_decision
    ? `Approval request ${query.approval_decision}.`
    : query.approval_error
      ? `Approval decision failed safely. Code: ${query.approval_error}${
          query.request_id ? ` Request: ${query.request_id}` : ""
        }`
      : null;

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Approvals"
        title="Risk decisions"
        description="Approval queues will expose safe evidence, expiry, step-up state, and race-safe terminal outcomes without exposing provider payloads."
      />

      <SafePanel
        title="Pending requests"
        description="Approver eligibility remains server-authoritative; hidden UI never substitutes for denial checks."
      >
        {decisionMessage ? (
          <div className="mb-5 rounded-2xl border border-border bg-background/60 p-4 text-sm text-muted-foreground">
            {decisionMessage}
          </div>
        ) : null}

        {approvals.length === 0 ? (
          <EmptyState
            title="No approval requests"
            description="Approval requests will appear here when an MCP tool asks for governed write permission."
          />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Approval requests for this workspace</caption>
              <thead className="bg-background/70 text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Request
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Risk
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Expires
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Decision
                  </th>
                </tr>
              </thead>
              <tbody>
                {approvals.map((approval) => {
                  const decisionDisabled =
                    !canDecide ||
                    approval.status !== "pending" ||
                    approval.requesterUserId === tenant.ctx.actorUserId;

                  return (
                    <tr key={approval.id} className="border-t border-border align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium">{approval.toolName}</div>
                        <div className="mt-1 max-w-xl text-muted-foreground">
                          {approval.safeSummary}
                        </div>
                        <div className="mt-2 font-mono text-xs text-muted-foreground">
                          {approval.id}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge>{approval.risk}</StatusBadge>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge>{approval.status}</StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {new Date(approval.expiresAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <form action={decideApprovalAction.bind(null, tenant.workspace.slug)}>
                            <input
                              type="hidden"
                              name="approval_request_id"
                              value={approval.id}
                            />
                            <input type="hidden" name="decision" value="approved" />
                            <button
                              type="submit"
                              disabled={decisionDisabled}
                              className="rounded-full border border-border px-3 py-1.5 text-xs text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Approve
                            </button>
                          </form>
                          <form action={decideApprovalAction.bind(null, tenant.workspace.slug)}>
                            <input
                              type="hidden"
                              name="approval_request_id"
                              value={approval.id}
                            />
                            <input type="hidden" name="decision" value="rejected" />
                            <button
                              type="submit"
                              disabled={decisionDisabled}
                              className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </form>
                          {showDevSecondApprover && approval.status === "pending" ? (
                            <form
                              action={devApproveAsSecondApproverAction.bind(
                                null,
                                tenant.workspace.slug,
                              )}
                            >
                              <input
                                type="hidden"
                                name="approval_request_id"
                                value={approval.id}
                              />
                              <button
                                type="submit"
                                className="rounded-full border border-primary/50 px-3 py-1.5 text-xs text-foreground"
                                title="Development-only helper that approves using a synthetic second approver."
                              >
                                Dev approve
                              </button>
                            </form>
                          ) : null}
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
    </div>
  );
}
