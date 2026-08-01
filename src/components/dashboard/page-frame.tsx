type DashboardPageHeaderProps = Readonly<{
  eyebrow: string;
  title: string;
  description: string;
  actionLabel?: string;
}>;

type MetricCardProps = Readonly<{
  label: string;
  value: string;
  detail: string;
}>;

type SafePanelProps = Readonly<{
  title: string;
  description: string;
  children: React.ReactNode;
}>;

type EmptyStateProps = Readonly<{
  title: string;
  description: string;
}>;

export function DashboardPageHeader({
  eyebrow,
  title,
  description,
  actionLabel,
}: DashboardPageHeaderProps) {
  return (
    <header className="flex flex-col gap-5 border-b border-border pb-8 md:flex-row md:items-end md:justify-between">
      <div className="space-y-3">
        <p className="font-mono text-xs uppercase tracking-[0.28em] text-muted-foreground">
          {eyebrow}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">{title}</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground md:text-base">
          {description}
        </p>
      </div>
      {actionLabel ? (
        <button
          type="button"
          disabled
          className="w-fit rounded-full border border-border px-4 py-2 text-sm text-muted-foreground disabled:cursor-not-allowed disabled:opacity-70"
        >
          {actionLabel}
        </button>
      ) : null}
    </header>
  );
}

export function MetricCard({ label, value, detail }: MetricCardProps) {
  return (
    <article className="rounded-2xl border border-border bg-card p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-3 text-3xl font-semibold tracking-tight">{value}</p>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{detail}</p>
    </article>
  );
}

export function SafePanel({ title, description, children }: SafePanelProps) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="mb-5">
        <h2 className="text-lg font-medium">{title}</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

export function EmptyState({ title, description }: EmptyStateProps) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-background/50 p-6 text-center">
      <h3 className="font-medium">{title}</h3>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted-foreground">{description}</p>
    </div>
  );
}

export function StatusBadge({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <span className="inline-flex rounded-full border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground">
      {children}
    </span>
  );
}
