import Link from "next/link";
import {
  Activity,
  BarChart3,
  Boxes,
  ClipboardCheck,
  DatabaseZap,
  FileClock,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  SearchCheck,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

type DashboardShellProps = Readonly<{
  slug: string;
  workspaceName: string;
  workspaceStatus: string;
  role: string;
  children: React.ReactNode;
}>;

type NavItem = Readonly<{
  label: string;
  href: string;
  icon: LucideIcon;
}>;

const primaryNav: NavItem[] = [
  { label: "Overview", href: "overview", icon: LayoutDashboard },
  { label: "Providers", href: "providers", icon: Boxes },
  { label: "GitHub", href: "github", icon: GitBranch },
  { label: "MCP Tokens", href: "mcp-tokens", icon: KeyRound },
  { label: "Approvals", href: "approvals", icon: ClipboardCheck },
  { label: "Activity", href: "activity", icon: Activity },
  { label: "Recovery", href: "reconciliation", icon: SearchCheck },
  { label: "Deployments", href: "deployments", icon: DatabaseZap },
  { label: "Usage", href: "usage", icon: BarChart3 },
  { label: "Audit", href: "audit", icon: FileClock },
  { label: "Members", href: "settings/members", icon: Users },
  { label: "Settings", href: "settings/general", icon: Settings },
] as const;

export function DashboardShell({
  slug,
  workspaceName,
  workspaceStatus,
  role,
  children,
}: DashboardShellProps) {
  const workspaceHref = `/w/${encodeURIComponent(slug)}`;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <aside className="fixed inset-y-0 left-0 hidden w-72 border-r border-border bg-card/70 px-5 py-6 backdrop-blur md:flex md:flex-col">
        <Link href="/" className="flex items-center gap-3" aria-label="DevBridge home">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/15 text-primary">
            <ShieldCheck aria-hidden="true" className="h-5 w-5" />
          </span>
          <span>
            <span className="block text-lg font-semibold tracking-tight">DevBridge</span>
            <span className="block text-xs text-muted-foreground">MCP control plane</span>
          </span>
        </Link>

        <div className="mt-8 rounded-2xl border border-border bg-background/60 p-4">
          <p className="text-xs uppercase tracking-[0.22em] text-muted-foreground">Workspace</p>
          <p className="mt-2 font-medium">{workspaceName}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {slug} · {role} · {workspaceStatus}
          </p>
        </div>

        <nav aria-label="Workspace navigation" className="mt-6 flex flex-1 flex-col gap-1">
          {primaryNav.map((item) => (
            <Link
              key={item.href}
              href={`${workspaceHref}/${item.href}`}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <item.icon aria-hidden="true" className="h-4 w-4" />
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="rounded-2xl border border-border bg-background/60 p-4 text-xs leading-5 text-muted-foreground">
          Development environment. Provider writes remain behind MCP approval and idempotency gates.
        </div>
      </aside>

      <div className="md:pl-72">
        <header className="sticky top-0 z-10 border-b border-border bg-background/90 px-4 py-3 backdrop-blur md:px-8">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
            <Link href={`${workspaceHref}/overview`} className="font-semibold md:hidden">
              DevBridge
            </Link>
            <p className="hidden text-sm text-muted-foreground md:block">
              Workspace routes are scaffolded; server authorization will remain authoritative.
            </p>
            <Link
              href="/onboarding"
              className="rounded-full border border-border px-3 py-1.5 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Workspace picker
            </Link>
          </div>
          <nav
            aria-label="Mobile workspace navigation"
            className="mt-3 flex gap-2 overflow-x-auto pb-1 md:hidden"
          >
            {primaryNav.map((item) => (
              <Link
                key={item.href}
                href={`${workspaceHref}/${item.href}`}
                className="whitespace-nowrap rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </header>

        <main className="mx-auto max-w-6xl px-4 py-8 md:px-8">{children}</main>
      </div>
    </div>
  );
}
