import { DashboardPageHeader, EmptyState, SafePanel } from "@/components/dashboard/page-frame";

export default function SecuritySettingsPage() {
  return (
    <div className="space-y-8">
      <DashboardPageHeader
        eyebrow="Settings"
        title="Security posture"
        description="Security settings will show session, token, provider, incident, and export posture with Owner-level controls."
      />

      <SafePanel
        title="Incident controls"
        description="Containment actions must not delete evidence or bypass MCP provider-write gates."
      >
        <EmptyState
          title="Security controls pending"
          description="Future controls will require fresh authorization, explicit labels, and durable audit events."
        />
      </SafePanel>
    </div>
  );
}
