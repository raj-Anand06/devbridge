import Link from "next/link";

import { isAppError } from "@/lib/errors/app-error";
import { requireDashboardSession } from "@/server/auth/dashboard-session";
import { generateRequestId } from "@/server/http/request-context";
import { listWorkspacesForDashboardUser } from "@/server/repositories/workspaces";
import { createWorkspaceAction } from "./actions";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const errorMessages: Record<string, string> = {
  INVALID_REQUEST: "Check the workspace name and slug format, then try again.",
  CONFLICT: "That workspace slug is already taken. Choose another slug.",
  DATABASE_UNAVAILABLE: "The database is unavailable. Try again after configuration is complete.",
  CONFIGURATION_INVALID: "DevBridge is not fully configured for workspace creation yet.",
};

export default async function OnboardingPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ error?: string }>;
}>) {
  const requestId = generateRequestId();
  const { error } = await searchParams;
  const sessionResult = await getOptionalDashboardSession(requestId);

  if (sessionResult.status === "unauthenticated") {
    return (
      <OnboardingShell>
        <section className="rounded-3xl border border-border bg-card p-6">
          <h2 className="text-xl font-semibold tracking-tight">Sign in before creating a workspace</h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            Workspace creation binds you as the first Owner and writes the initial audit event, so
            DevBridge needs a dashboard session first.
          </p>
          <Link
            href="/login?callbackUrl=/onboarding"
            className="mt-6 inline-flex rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            Sign in with GitHub
          </Link>
        </section>
      </OnboardingShell>
    );
  }

  if (sessionResult.status === "error") {
    return (
      <OnboardingShell>
        <section className="rounded-3xl border border-border bg-card p-6">
          <h2 className="text-xl font-semibold tracking-tight">Workspace setup is unavailable</h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            {errorMessages[sessionResult.code] ?? "DevBridge could not load workspace setup."}
          </p>
          <p className="mt-3 font-mono text-xs text-muted-foreground">Request ID: {requestId}</p>
        </section>
      </OnboardingShell>
    );
  }

  const workspaces = await listWorkspacesForDashboardUser(sessionResult.userId, requestId);

  return (
    <OnboardingShell>
      {error ? (
        <div className="rounded-2xl border border-destructive/50 bg-destructive/10 p-4 text-sm text-foreground">
          {errorMessages[error] ?? "Workspace creation failed. Please try again."}
        </div>
      ) : null}

      <section className="grid gap-6 lg:grid-cols-[0.95fr_1.05fr]">
        <form action={createWorkspaceAction} className="rounded-3xl border border-border bg-card p-6">
          <h2 className="text-xl font-semibold tracking-tight">Create a workspace</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            This creates the workspace, your Owner membership, the default policy, and the first
            audit event in one transaction.
          </p>

          <label className="mt-6 block text-sm font-medium" htmlFor="name">
            Workspace name
          </label>
          <input
            id="name"
            name="name"
            required
            minLength={2}
            maxLength={80}
            placeholder="Acme Engineering"
            className="mt-2 w-full rounded-2xl border border-border bg-background px-4 py-3 text-sm outline-none focus:border-ring"
          />

          <label className="mt-4 block text-sm font-medium" htmlFor="slug">
            Workspace slug
          </label>
          <input
            id="slug"
            name="slug"
            required
            minLength={3}
            maxLength={48}
            pattern="[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,46}[a-z0-9]"
            placeholder="acme-engineering"
            className="mt-2 w-full rounded-2xl border border-border bg-background px-4 py-3 font-mono text-sm outline-none focus:border-ring"
          />
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Lowercase letters, numbers, and single hyphens. Slugs are non-secret.
          </p>

          <button
            type="submit"
            className="mt-6 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            Create workspace
          </button>
        </form>

        <section className="rounded-3xl border border-border bg-card p-6">
          <h2 className="text-xl font-semibold tracking-tight">Your workspaces</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Only active memberships are listed. Server authorization still rechecks every route.
          </p>

          {workspaces.length === 0 ? (
            <div className="mt-6 rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
              No workspaces yet. Create your first workspace to continue.
            </div>
          ) : (
            <div className="mt-6 space-y-3">
              {workspaces.map((workspace) => (
                <Link
                  key={workspace.id}
                  href={`/w/${workspace.slug}/overview`}
                  className="block rounded-2xl border border-border bg-background/60 p-4 transition hover:bg-muted"
                >
                  <span className="block font-medium">{workspace.name}</span>
                  <span className="mt-1 block font-mono text-xs text-muted-foreground">
                    {workspace.slug} · {workspace.role} · {workspace.status}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </section>
    </OnboardingShell>
  );
}

function OnboardingShell({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-8 px-6 py-12">
      <section className="space-y-4">
        <p className="font-mono text-xs uppercase tracking-[0.28em] text-muted-foreground">
          Onboarding
        </p>
        <h1 className="text-4xl font-semibold tracking-tight">Create or open a workspace</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground md:text-base">
          A workspace is the DevBridge tenant boundary. Creation is transactional and starts with
          you as an active Owner.
        </p>
      </section>
      {children}
    </main>
  );
}

async function getOptionalDashboardSession(requestId: string): Promise<
  | {
      status: "authenticated";
      userId: string;
    }
  | {
      status: "unauthenticated";
    }
  | {
      status: "error";
      code: string;
    }
> {
  try {
    const session = await requireDashboardSession(requestId);
    return {
      status: "authenticated",
      userId: session.user.id,
    };
  } catch (error) {
    if (isAppError(error)) {
      if (error.code === "AUTH_REQUIRED") {
        return { status: "unauthenticated" };
      }

      return { status: "error", code: error.code };
    }

    throw error;
  }
}
