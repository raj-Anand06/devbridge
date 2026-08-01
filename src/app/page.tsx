import Link from "next/link";
import { ShieldCheck, Workflow, Wrench } from "lucide-react";

const cards = [
  {
    title: "MCP control plane",
    description: "Remote HTTP MCP endpoint with tool, approval, and provider boundaries.",
    icon: Workflow,
  },
  {
    title: "Tenant-safe by design",
    description: "Every protected path is scoped through workspace authorization and audit evidence.",
    icon: ShieldCheck,
  },
  {
    title: "Implementation started",
    description: "The 20-step architecture is locked; coding now begins from the safety foundation.",
    icon: Wrench,
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-8 px-6 py-12">
      <section className="space-y-4">
        <p className="font-mono text-sm uppercase tracking-[0.28em] text-muted-foreground">
          DevBridge MCP
        </p>
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight sm:text-6xl">
          A secure bridge between coding agents and developer tools.
        </h1>
        <p className="max-w-2xl text-lg leading-8 text-muted-foreground">
          This scaffold starts the implementation phase from the locked architecture:
          workspace isolation, safe provider adapters, approval gates, audit evidence,
          rate limits, and cautious rollout controls.
        </p>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <article key={card.title} className="rounded-2xl border border-border bg-card p-5">
              <Icon aria-hidden="true" className="mb-4 h-6 w-6 text-primary" />
              <h2 className="text-lg font-medium">{card.title}</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{card.description}</p>
            </article>
          );
        })}
      </section>

      <div className="flex flex-wrap gap-3">
        <Link
          href="/login"
          className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          Open login shell
        </Link>
        <Link
          href="/w/demo/overview"
          className="rounded-full border border-border px-4 py-2 text-sm text-muted-foreground"
        >
          Preview dashboard routes
        </Link>
      </div>
    </main>
  );
}
