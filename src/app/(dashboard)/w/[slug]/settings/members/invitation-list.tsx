"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { revokeWorkspaceInvitationAction } from "./actions";

type Invitation = {
  id: string;
  role: string;
  status: string;
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
};

export function InvitationList({ slug, invitations, canRevoke }: Readonly<{ slug: string; invitations: Invitation[]; canRevoke: boolean }>) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function revoke(invitationId: string) {
    setPendingId(invitationId);
    setFeedback(null);
    const result = await revokeWorkspaceInvitationAction(slug, invitationId);
    if (result.ok) {
      setFeedback(result.changed ? "Invitation revoked." : "Invitation was already terminal.");
      router.refresh();
    } else {
      setFeedback(`${result.message} Request ID: ${result.requestId}`);
    }
    setPendingId(null);
  }

  if (invitations.length === 0) return <p className="text-sm text-muted-foreground">No invitations have been created.</p>;

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[620px] border-collapse text-left text-sm">
          <thead className="bg-background/70 text-muted-foreground"><tr><th className="px-4 py-3 font-medium">Invitation</th><th className="px-4 py-3 font-medium">Role</th><th className="px-4 py-3 font-medium">Status</th><th className="px-4 py-3 font-medium">Expires</th><th className="px-4 py-3 text-right font-medium">Action</th></tr></thead>
          <tbody>{invitations.map((invitation) => {
            const revokable = canRevoke && invitation.status === "pending";
            return <tr key={invitation.id} className="border-t border-border"><td className="px-4 py-3 font-mono text-xs text-muted-foreground">{invitation.id}</td><td className="px-4 py-3">{invitation.role.toLowerCase()}</td><td className="px-4 py-3">{invitation.status}</td><td className="px-4 py-3 text-muted-foreground">{new Date(invitation.expiresAt).toLocaleString()}</td><td className="px-4 py-3 text-right"><button type="button" disabled={!revokable || pendingId === invitation.id} onClick={() => revoke(invitation.id)} className="rounded-full border border-border px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50">{pendingId === invitation.id ? "Revoking…" : "Revoke"}</button></td></tr>;
          })}</tbody>
        </table>
      </div>
      <p aria-live="polite" className="text-sm text-muted-foreground">{feedback}</p>
    </div>
  );
}
