import Link from "next/link";

export default function WorkspaceNotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-12">
      <section className="rounded-3xl border border-border bg-card p-8">
        <p className="font-mono text-xs uppercase tracking-[0.28em] text-muted-foreground">
          Workspace unavailable
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">Workspace not found</h1>
        <p className="mt-4 text-sm leading-6 text-muted-foreground">
          The workspace may not exist, may have been removed, or you may not currently have
          access. DevBridge uses the same safe response for unknown and unauthorized workspace
          slugs.
        </p>
        <Link
          href="/onboarding"
          className="mt-8 inline-flex rounded-full border border-border px-4 py-2 text-sm text-muted-foreground"
        >
          Go to workspace picker
        </Link>
      </section>
    </main>
  );
}
