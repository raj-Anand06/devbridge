import {
  DashboardPageHeader,
  EmptyState,
  SafePanel,
  StatusBadge,
} from "@/components/dashboard/page-frame";
import { cookies } from "next/headers";
import { AUDIT_EXPORT_COOKIE } from "@/server/audit/export-cookie";
import { generateRequestId } from "@/server/http/request-context";
import { listAuditEventsForTenant } from "@/server/repositories/audit-events";
import { getLatestAuditVerificationForTenant } from "@/server/repositories/audit-verifications";
import { requireDashboardTenantForRoute } from "../_lib/require-dashboard-tenant";
import { requestAuditExportAction, verifyAuditChainAction } from "./actions";

export default async function AuditPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    export_action?: string;
    export_error?: string;
    verification_status?: string;
    verification_error?: string;
    request_id?: string;
  }>;
}>) {
  const { slug } = await params;
  const query = await searchParams;
  const tenant = await requireDashboardTenantForRoute(slug, generateRequestId());
  const events = await listAuditEventsForTenant(tenant.ctx);
  const latestVerification = await getLatestAuditVerificationForTenant(tenant.ctx);
  const canExport = tenant.ctx.role === "OWNER";
  const canVerify = tenant.ctx.role === "OWNER" || tenant.ctx.role === "ADMIN";
  const hasPendingExport = (await cookies()).has(AUDIT_EXPORT_COOKIE);
  const exportMessage = query.export_action
    ? "Your protected audit export is ready. Download it once within 15 minutes."
    : query.export_error
      ? `Audit export failed safely. Code: ${query.export_error}${
          query.request_id ? ` Request: ${query.request_id}` : ""
        }`
      : null;
  const verificationMessage = query.verification_status
    ? `Audit chain verification completed: ${query.verification_status.replace(/_/g, " ")}.`
    : query.verification_error
      ? `Audit verification failed safely. Code: ${query.verification_error}${
          query.request_id ? ` Request: ${query.request_id}` : ""
        }`
      : null;

  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Audit"
        title="Audit timeline and integrity"
        description="The durable audit ledger exposes redacted evidence and integrity hashes without becoming a second raw log store."
      />

      <SafePanel
        title="Ledger integrity verification"
        description="The verifier checks sequence continuity and previous-hash linkage for the latest 500 workspace events. Larger ledgers are labelled partial rather than claiming a full scan."
      >
        {verificationMessage ? (
          <div className="mb-5 rounded-2xl border border-border bg-background/60 p-4 text-sm text-muted-foreground">
            {verificationMessage}
          </div>
        ) : null}
        {latestVerification ? (
          <div className="rounded-2xl border border-border bg-background/50 p-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge>{latestVerification.status.replace(/_/g, " ")}</StatusBadge>
              <span className="text-muted-foreground">
                Checked {latestVerification.eventsChecked} events at {new Date(latestVerification.verifiedAt).toLocaleString()}.
              </span>
            </div>
            <p className="mt-3 text-muted-foreground">
              Sequence {latestVerification.firstSequence ?? "none"} to {latestVerification.lastSequence ?? "none"}; ending hash {latestVerification.endingHashPrefix ?? "none"}.
              {latestVerification.mismatchSequence
                ? ` Mismatch detected at sequence ${latestVerification.mismatchSequence}.`
                : ""}
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No audit verification checkpoint exists yet.</p>
        )}
        <form action={verifyAuditChainAction.bind(null, tenant.workspace.slug)} className="mt-5">
          <button
            type="submit"
            disabled={!canVerify}
            className="rounded-full border border-border px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
          >
            Run bounded verifier
          </button>
        </form>
      </SafePanel>

      <SafePanel
        title="Audit export"
        description="Only an active Owner can request an export. Downloads are single-use, expire after 15 minutes, require the current dashboard session, and contain only bounded safe audit fields."
      >
        {exportMessage ? (
          <div className="mb-5 rounded-2xl border border-border bg-background/60 p-4 text-sm text-muted-foreground">
            {exportMessage}
          </div>
        ) : null}

        {hasPendingExport && canExport ? (
          <a
            href={`/api/workspaces/${encodeURIComponent(tenant.workspace.slug)}/audit-export`}
            className="inline-flex rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            Download protected CSV
          </a>
        ) : null}

        <form action={requestAuditExportAction.bind(null, tenant.workspace.slug)} className="mt-5 grid gap-4 md:grid-cols-4">
          <label className="text-sm">
            Event type (optional)
            <input
              name="event_type"
              placeholder="approval.approved"
              disabled={!canExport}
              maxLength={80}
              className="mt-2 block w-full rounded-xl border border-border bg-background px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
            />
          </label>
          <label className="text-sm">
            From date (UTC)
            <input
              type="date"
              name="from_date"
              disabled={!canExport}
              className="mt-2 block w-full rounded-xl border border-border bg-background px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
            />
          </label>
          <label className="text-sm">
            To date (UTC)
            <input
              type="date"
              name="to_date"
              disabled={!canExport}
              className="mt-2 block w-full rounded-xl border border-border bg-background px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={!canExport}
              className="w-full rounded-full border border-border px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
            >
              Request export
            </button>
          </div>
        </form>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          Date ranges are limited to 31 days and exports contain at most 2,000 audit events. Export request and download are both recorded in the audit ledger.
        </p>
      </SafePanel>

      <SafePanel
        title="Audit events"
        description="The PostgreSQL audit ledger remains the durable source of truth."
      >
        {events.length === 0 ? (
          <EmptyState
            title="No audit rows"
            description="Audit events will appear here after workspace, provider, approval, token, or execution changes."
          />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Audit events for this workspace</caption>
              <thead className="bg-background/70 text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Event
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Actor
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Safe payload
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Integrity
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Created
                  </th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id} className="border-t border-border align-top">
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge>#{event.sequenceNumber}</StatusBadge>
                        <span className="font-medium">{event.eventType}</span>
                      </div>
                      <div className="mt-2 font-mono text-xs text-muted-foreground">
                        {event.id}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      <div>{event.actorType}</div>
                      {event.actorUserId ? (
                        <div className="mt-1 font-mono text-xs">
                          {shortOpaqueId(event.actorUserId)}
                        </div>
                      ) : null}
                    </td>
                    <td className="max-w-md px-4 py-3">
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-background/60 p-3 font-mono text-xs leading-5 text-muted-foreground">
                        {JSON.stringify(event.safePayload, null, 2)}
                      </pre>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                      <div>event {event.eventHashPrefix}</div>
                      <div className="mt-1">
                        prev {event.previousHashPrefix ?? "chain-start"}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {new Date(event.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SafePanel>
    </div>
  );
}

function shortOpaqueId(value: string) {
  if (value.length <= 10) {
    return value;
  }

  return `${value.slice(0, 4)}…${value.slice(-6)}`;
}
