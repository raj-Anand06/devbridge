"use client";

import { Check, Copy, KeyRound, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { createMcpTokenAction } from "./actions";

type OneTimeToken = {
  value: string;
  expiresAt: string;
};

export function CreateTokenForm({
  slug,
  canCreate,
}: Readonly<{
  slug: string;
  canCreate: boolean;
}>) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [isPending, setIsPending] = useState(false);
  const [revealedToken, setRevealedToken] = useState<OneTimeToken | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsPending(true);
    setFeedback(null);
    setCopied(false);

    const result = await createMcpTokenAction(slug, new FormData(event.currentTarget));

    if (result.ok) {
      setRevealedToken({
        value: result.rawToken,
        expiresAt: result.expiresAt,
      });
      formRef.current?.reset();
      router.refresh();
    } else {
      setFeedback(`${result.message} Request ID: ${result.requestId}`);
    }

    setIsPending(false);
  }

  async function copyToken() {
    if (!revealedToken) return;

    await navigator.clipboard.writeText(revealedToken.value);
    setCopied(true);
  }

  function dismissToken() {
    setRevealedToken(null);
    setCopied(false);
    setFeedback("The one-time token was dismissed and cannot be shown again.");
  }

  if (!canCreate) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-background/50 p-5 text-sm leading-6 text-muted-foreground">
        Your current role or workspace state does not permit MCP token creation.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {revealedToken ? (
        <section
          aria-labelledby="one-time-token-title"
          className="rounded-2xl border border-primary/40 bg-primary/10 p-5"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 id="one-time-token-title" className="font-medium">
                Copy this token now
              </h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                It is shown once and disappears permanently when dismissed or the page reloads.
              </p>
            </div>
            <button
              type="button"
              onClick={dismissToken}
              aria-label="Dismiss one-time token"
              className="rounded-full p-2 text-muted-foreground hover:bg-background hover:text-foreground"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>

          <code className="mt-4 block break-all rounded-xl border border-border bg-background p-4 font-mono text-sm text-foreground">
            {revealedToken.value}
          </code>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={copyToken}
              className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
            >
              {copied ? (
                <Check aria-hidden="true" className="h-4 w-4" />
              ) : (
                <Copy aria-hidden="true" className="h-4 w-4" />
              )}
              {copied ? "Copied" : "Copy token"}
            </button>
            <span className="text-xs text-muted-foreground">
              Expires {formatUtcDate(revealedToken.expiresAt)}
            </span>
          </div>
          <p aria-live="polite" className="sr-only">
            {copied ? "Token copied to clipboard." : ""}
          </p>
        </section>
      ) : null}

      <form ref={formRef} onSubmit={handleSubmit} className="space-y-4">
        <label className="block text-sm font-medium" htmlFor="token-label">
          Token label
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            id="token-label"
            name="label"
            type="text"
            minLength={2}
            maxLength={80}
            required
            autoComplete="off"
            placeholder="VS Code on this laptop"
            className="min-w-0 flex-1 rounded-xl border border-border bg-background px-4 py-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
          <button
            type="submit"
            disabled={isPending || revealedToken !== null}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60"
          >
            <KeyRound aria-hidden="true" className="h-4 w-4" />
            {isPending ? "Creating…" : "Create token"}
          </button>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          New tokens receive read-only MCP scope and expire after 90 days.
        </p>
      </form>

      <p aria-live="polite" className="text-sm text-muted-foreground">
        {feedback}
      </p>
    </div>
  );
}

function formatUtcDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(value));
}
