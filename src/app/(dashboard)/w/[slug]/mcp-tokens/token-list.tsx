"use client";

import { Ban, RotateCcw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import type { McpTokenMetadata } from "@/server/repositories/mcp-tokens";
import { revokeMcpTokenAction } from "./actions";

const dateFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export function TokenList({
  slug,
  tokens,
  canRevoke,
}: Readonly<{
  slug: string;
  tokens: McpTokenMetadata[];
  canRevoke: boolean;
}>) {
  const router = useRouter();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function revokeToken(tokenId: string) {
    setPendingId(tokenId);
    setFeedback(null);

    const result = await revokeMcpTokenAction(slug, tokenId);

    if (result.ok) {
      setFeedback(result.changed ? "Token revoked." : "Token was already revoked.");
      setConfirmingId(null);
      router.refresh();
    } else {
      setFeedback(`${result.message} Request ID: ${result.requestId}`);
    }

    setPendingId(null);
  }

  if (tokens.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-background/50 p-6 text-center">
        <h3 className="font-medium">No MCP tokens issued</h3>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
          Create a read-only token above, then copy it into your MCP-capable IDE.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[760px] border-collapse text-left text-sm">
          <caption className="sr-only">MCP token metadata for this workspace</caption>
          <thead className="bg-background/70 text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">
                Label
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Token prefix
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Created
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Last used
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Status
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {tokens.map((token) => {
              const revoked = token.revokedAt !== null;
              const expired = token.expiresAt !== null && new Date(token.expiresAt) <= new Date();
              const confirming = confirmingId === token.id;
              const pending = pendingId === token.id;

              return (
                <tr key={token.id} className="border-t border-border align-top">
                  <td className="px-4 py-4 font-medium">{token.label}</td>
                  <td className="px-4 py-4 font-mono text-xs text-muted-foreground">
                    {token.prefix}…
                  </td>
                  <td className="px-4 py-4 text-muted-foreground">
                    <time dateTime={token.createdAt}>{formatUtcDate(token.createdAt)}</time>
                  </td>
                  <td className="px-4 py-4 text-muted-foreground">
                    {token.lastUsedAt ? (
                      <time dateTime={token.lastUsedAt}>{formatUtcDate(token.lastUsedAt)}</time>
                    ) : (
                      "Never"
                    )}
                  </td>
                  <td className="px-4 py-4">
                    <span className="inline-flex rounded-full border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground">
                      {revoked ? "Revoked" : expired ? "Expired" : "Active"}
                    </span>
                  </td>
                  <td className="px-4 py-4 text-right">
                    {!revoked && canRevoke ? (
                      confirming ? (
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => void revokeToken(token.id)}
                            disabled={pending}
                            className="inline-flex items-center gap-1.5 rounded-full bg-destructive px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                          >
                            <Ban aria-hidden="true" className="h-3.5 w-3.5" />
                            {pending ? "Revoking…" : "Confirm revoke"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingId(null)}
                            disabled={pending}
                            aria-label={`Cancel revoking ${token.label}`}
                            className="rounded-full border border-border p-1.5 text-muted-foreground hover:text-foreground"
                          >
                            <X aria-hidden="true" className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmingId(token.id)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
                        >
                          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                          Revoke
                        </button>
                      )
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p aria-live="polite" className="text-sm text-muted-foreground">
        {feedback}
      </p>
    </div>
  );
}

function formatUtcDate(value: string) {
  return dateFormatter.format(new Date(value));
}
