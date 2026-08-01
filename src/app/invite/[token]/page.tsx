import { ShieldCheck } from "lucide-react";

import { acceptWorkspaceInvitationAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function InvitationPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string; request_id?: string }>;
}>) {
  const { token } = await params;
  const query = await searchParams;
  const message = query.error
    ? `This invitation cannot be accepted. Code: ${query.error}${
        query.request_id ? ` Request: ${query.request_id}` : ""
      }`
    : null;

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-12">
      <section className="rounded-3xl border border-border bg-card p-8 shadow-2xl shadow-black/20">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/15 text-primary">
          <ShieldCheck aria-hidden="true" className="h-6 w-6" />
        </div>
        <p className="mt-8 font-mono text-xs uppercase tracking-[0.28em] text-muted-foreground">
          DevBridge workspace invitation
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">Join this workspace</h1>
        <p className="mt-4 text-sm leading-6 text-muted-foreground">
          Sign in with your GitHub dashboard account, then accept this one-time invitation. The link expires after seven days and cannot grant Owner access.
        </p>
        {message ? (
          <p className="mt-5 rounded-2xl border border-border bg-background/60 p-4 text-sm text-muted-foreground">
            {message}
          </p>
        ) : null}
        <form action={acceptWorkspaceInvitationAction.bind(null, token)} className="mt-7">
          <button type="submit" className="rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground">
            Sign in and accept invitation
          </button>
        </form>
      </section>
    </main>
  );
}
