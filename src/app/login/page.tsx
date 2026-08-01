import Link from "next/link";
import { KeyRound, ShieldCheck } from "lucide-react";

import { GitHubSignInButton } from "@/app/login/github-sign-in-button";
import { getDashboardAuthState } from "@/server/auth/dashboard-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default function LoginPage() {
  const authState = getDashboardAuthState();

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-12">
      <section className="rounded-3xl border border-border bg-card p-8 shadow-2xl shadow-black/20">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/15 text-primary">
          <ShieldCheck aria-hidden="true" className="h-6 w-6" />
        </div>
        <p className="mt-8 font-mono text-xs uppercase tracking-[0.28em] text-muted-foreground">
          DevBridge dashboard
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">Sign in to continue</h1>
        <p className="mt-4 text-sm leading-6 text-muted-foreground">
          Sign in with GitHub to create or open a DevBridge workspace. Authentication is
          handled through the configured OAuth application.
        </p>
        {authState.configured ? (
          <GitHubSignInButton />
        ) : (
          <div className="mt-8 rounded-2xl border border-border bg-background/60 p-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <KeyRound aria-hidden="true" className="h-4 w-4 text-primary" />
              GitHub login is not configured yet
            </div>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Add these server-only environment variables before enabling sign-in:
            </p>
            <ul className="mt-3 space-y-1 font-mono text-xs text-muted-foreground">
              {authState.missing.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </div>
        )}
        <Link
          href="/"
          className="mt-4 block text-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Back to product overview
        </Link>
      </section>
    </main>
  );
}
