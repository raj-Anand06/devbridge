"use client";

import { Boxes, Cloud, PowerOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { ProviderConnectionSummary } from "@/server/repositories/provider-connections";
import {
  connectGithubIdentityAction,
  connectVercelMetadataAction,
  connectVercelTokenAction,
  disableProviderConnectionAction,
} from "./actions";

export function ConnectGithubIdentityButton({
  slug,
  canManage,
}: Readonly<{
  slug: string;
  canManage: boolean;
}>) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);

  function connect() {
    setFeedback(null);

    startTransition(async () => {
      const result = await connectGithubIdentityAction(slug);

      if (result.ok) {
        setFeedback(result.message);
        router.refresh();
      } else {
        setFeedback(`${result.message} Request ID: ${result.requestId}`);
      }
    });
  }

  return (
    <div className="rounded-2xl border border-border bg-background/60 p-5">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h2 className="text-lg font-medium">GitHub OAuth connection</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            Connect GitHub through the provider OAuth flow. DevBridge verifies the returned
            identity, encrypts the access token, and stores only safe connection metadata.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          {canManage ? (
            <a
              href={`/api/providers/github/start?workspace=${encodeURIComponent(slug)}`}
              className="inline-flex w-fit items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Boxes aria-hidden="true" className="h-4 w-4" />
              Connect GitHub OAuth
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="inline-flex w-fit items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground opacity-60"
            >
              <Boxes aria-hidden="true" className="h-4 w-4" />
              Connect GitHub OAuth
            </button>
          )}
          <button
            type="button"
            onClick={connect}
            disabled={!canManage || isPending}
            className="inline-flex w-fit items-center justify-center gap-2 rounded-full border border-border px-4 py-2 text-sm text-muted-foreground transition hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isPending ? "Linking..." : "Metadata-only link"}
          </button>
        </div>
      </div>

      {!canManage ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Only workspace Owners and Admins can manage provider connections.
        </p>
      ) : null}

      <p aria-live="polite" className="mt-4 min-h-5 text-sm text-muted-foreground">
        {feedback}
      </p>
    </div>
  );
}

export function ConnectVercelMetadataButton({
  slug,
  canManage,
}: Readonly<{
  slug: string;
  canManage: boolean;
}>) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [label, setLabel] = useState("Vercel local read token");
  const [apiToken, setApiToken] = useState("");
  const [teamId, setTeamId] = useState("");

  function connect() {
    setFeedback(null);

    startTransition(async () => {
      const result = await connectVercelMetadataAction(slug);

      if (result.ok) {
        setFeedback(result.message);
        router.refresh();
      } else {
        setFeedback(`${result.message} Request ID: ${result.requestId}`);
      }
    });
  }

  function connectToken() {
    setFeedback(null);

    startTransition(async () => {
      const result = await connectVercelTokenAction(slug, {
        label,
        apiToken,
        teamId: teamId.trim() ? teamId : undefined,
      });

      if (result.ok) {
        setApiToken("");
        setFeedback(result.message);
        router.refresh();
      } else {
        setFeedback(`${result.message} Request ID: ${result.requestId}`);
      }
    });
  }

  return (
    <div className="rounded-2xl border border-border bg-background/60 p-5">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h2 className="text-lg font-medium">Vercel read-adapter scaffold</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            Link Vercel as workspace metadata before credentials or write adapters are
            introduced. This does not call Vercel and does not enable deployment writes.
          </p>
        </div>
        <button
          type="button"
          onClick={connect}
          disabled={!canManage || isPending}
          className="inline-flex w-fit items-center justify-center gap-2 rounded-full border border-border px-4 py-2 text-sm text-muted-foreground transition hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Cloud aria-hidden="true" className="h-4 w-4" />
          {isPending ? "Linking..." : "Metadata-only link"}
        </button>
      </div>

      <div className="mt-5 grid gap-3 rounded-2xl border border-border bg-card/40 p-4 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
        <label className="space-y-2 text-sm">
          <span className="font-medium">Safe label</span>
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            disabled={!canManage || isPending}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none transition focus:border-ring disabled:cursor-not-allowed disabled:opacity-60"
            placeholder="Vercel local read token"
            autoComplete="off"
          />
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">Vercel API token</span>
          <input
            value={apiToken}
            onChange={(event) => setApiToken(event.target.value)}
            disabled={!canManage || isPending}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm outline-none transition focus:border-ring disabled:cursor-not-allowed disabled:opacity-60"
            placeholder="Paste token once"
            type="password"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">Team ID optional</span>
          <input
            value={teamId}
            onChange={(event) => setTeamId(event.target.value)}
            disabled={!canManage || isPending}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm outline-none transition focus:border-ring disabled:cursor-not-allowed disabled:opacity-60"
            placeholder="team_..."
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <button
          type="button"
          onClick={connectToken}
          disabled={!canManage || isPending || apiToken.trim().length < 20}
          className="inline-flex h-10 w-fit items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Cloud aria-hidden="true" className="h-4 w-4" />
          {isPending ? "Encrypting..." : "Connect token"}
        </button>
      </div>
      <p className="mt-3 text-xs leading-5 text-muted-foreground">
        The token is sent only to the server action, encrypted with workspace-scoped AAD,
        and never rendered after submission. Real Vercel reads are still separate from
        provider writes.
      </p>

      {!canManage ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Only workspace Owners and Admins can manage provider connections.
        </p>
      ) : null}

      <p aria-live="polite" className="mt-4 min-h-5 text-sm text-muted-foreground">
        {feedback}
      </p>
    </div>
  );
}

export function ProviderConnectionActions({
  slug,
  connection,
  canManage,
}: Readonly<{
  slug: string;
  connection: ProviderConnectionSummary;
  canManage: boolean;
}>) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);

  function disableConnection() {
    setFeedback(null);

    startTransition(async () => {
      const result = await disableProviderConnectionAction(slug, connection.id);

      if (result.ok) {
        setFeedback(result.message);
        router.refresh();
      } else {
        setFeedback(`${result.message} Request ID: ${result.requestId}`);
      }
    });
  }

  const disabled = connection.status === "disabled_by_admin";

  return (
    <div className="space-y-2 text-right">
      <button
        type="button"
        onClick={disableConnection}
        disabled={!canManage || disabled || isPending}
        className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground transition hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        <PowerOff aria-hidden="true" className="h-3.5 w-3.5" />
        {isPending ? "Disabling..." : disabled ? "Disabled" : "Disable"}
      </button>
      <p aria-live="polite" className="text-xs text-muted-foreground">
        {feedback}
      </p>
    </div>
  );
}
