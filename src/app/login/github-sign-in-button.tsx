"use client";

import { KeyRound } from "lucide-react";
import { signIn } from "next-auth/react";
import { useState } from "react";

export function GitHubSignInButton() {
  const [isRedirecting, setIsRedirecting] = useState(false);

  function handleSignIn() {
    setIsRedirecting(true);
    void signIn("github", { callbackUrl: "/onboarding" }).catch(() => {
      setIsRedirecting(false);
    });
  }

  return (
    <button
      type="button"
      onClick={handleSignIn}
      disabled={isRedirecting}
      className="mt-8 flex w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-wait disabled:opacity-70"
    >
      <KeyRound aria-hidden="true" className="h-4 w-4" />
      {isRedirecting ? "Redirecting to GitHub…" : "Continue with GitHub"}
    </button>
  );
}
