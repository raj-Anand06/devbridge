"use client";

import { Check, Copy, Link2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { createWorkspaceInvitationAction } from "./actions";

type OneTimeInvitation = { link: string; expiresAt: string };

export function CreateInvitationForm({
  slug,
  allowedRoles,
}: Readonly<{
  slug: string;
  allowedRoles: string[];
}>) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [invitation, setInvitation] = useState<OneTimeInvitation | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setFeedback(null);
    setCopied(false);
    const result = await createWorkspaceInvitationAction(slug, new FormData(event.currentTarget));
    if (result.ok) {
      setInvitation({ link: `${window.location.origin}/invite/${result.rawToken}`, expiresAt: result.expiresAt });
      formRef.current?.reset();
      router.refresh();
    } else {
      setFeedback(`${result.message} Request ID: ${result.requestId}`);
    }
    setPending(false);
  }

  async function copyInvitation() {
    if (!invitation) return;
    await navigator.clipboard.writeText(invitation.link);
    setCopied(true);
  }

  if (allowedRoles.length === 0) {
    return <p className="text-sm text-muted-foreground">Your current role cannot create invitations.</p>;
  }

  return (
    <div className="space-y-4">
      {invitation ? (
        <section className="rounded-2xl border border-primary/40 bg-primary/10 p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="font-medium">Copy this invitation link now</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                It is revealed once and expires in seven days. Anyone who receives it can accept the invited role after signing in, so share it only through an approved private channel.
              </p>
            </div>
            <button type="button" onClick={() => setInvitation(null)} aria-label="Dismiss invitation link" className="rounded-full p-2 text-muted-foreground hover:bg-background hover:text-foreground">
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
          <code className="mt-4 block break-all rounded-xl border border-border bg-background p-3 font-mono text-xs text-foreground">
            {invitation.link}
          </code>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" onClick={copyInvitation} className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
              {copied ? <Check aria-hidden="true" className="h-4 w-4" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
              {copied ? "Copied" : "Copy invitation"}
            </button>
            <span className="text-xs text-muted-foreground">Expires {new Date(invitation.expiresAt).toLocaleString()}</span>
          </div>
        </section>
      ) : null}

      <form ref={formRef} onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="block flex-1 text-sm">
          Invited role
          <select name="role" defaultValue={allowedRoles.includes("MEMBER") ? "MEMBER" : allowedRoles[0]} className="mt-2 block w-full rounded-xl border border-border bg-background px-3 py-2 text-sm">
            {allowedRoles.map((role) => <option key={role} value={role}>{role.toLowerCase()}</option>)}
          </select>
        </label>
        <button type="submit" disabled={pending || invitation !== null} className="inline-flex items-center justify-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50">
          <Link2 aria-hidden="true" className="h-4 w-4" />
          {pending ? "Creating…" : "Create invitation"}
        </button>
      </form>
      <p aria-live="polite" className="text-sm text-muted-foreground">{feedback}</p>
    </div>
  );
}
