import "server-only";

import type { NextAuthOptions } from "next-auth";
import GitHubProvider from "next-auth/providers/github";

import { inspectRuntimeEnv } from "@/lib/env";
import { hashAuthIdentitySubject } from "@/server/security/auth-identity";

export function getDashboardAuthOptions(): NextAuthOptions {
  const authState = getDashboardAuthState();

  return {
    session: {
      strategy: "jwt",
    },
    pages: {
      signIn: "/login",
      error: "/login",
    },
    providers: authState.configured
      ? [
          GitHubProvider({
            clientId: authState.githubClientId,
            clientSecret: authState.githubClientSecret,
          }),
        ]
      : [],
    callbacks: {
      jwt({ token, account }) {
        if (account?.provider && account.providerAccountId) {
          const identity = hashAuthIdentitySubject(account.provider, account.providerAccountId);
          token.devbridgeAuthProvider = identity.provider;
          token.devbridgeAuthSubjectHash = identity.subjectHash;
        }

        return token;
      },
      session({ session, token }) {
        if (session.user) {
          session.user.name = typeof token.name === "string" ? token.name : session.user.name;
          session.user.email = null;
          session.user.image = null;
        }

        session.devbridgeAuth =
          typeof token.devbridgeAuthProvider === "string" &&
          typeof token.devbridgeAuthSubjectHash === "string"
            ? {
                provider: token.devbridgeAuthProvider,
                subjectHash: token.devbridgeAuthSubjectHash,
              }
            : undefined;

        return session;
      },
    },
  };
}

export type DashboardAuthState =
  | {
      configured: true;
      githubClientId: string;
      githubClientSecret: string;
    }
  | {
      configured: false;
      missing: string[];
    };

export function getDashboardAuthState(): DashboardAuthState {
  const inspected = inspectRuntimeEnv();
  const env = inspected.env;

  if (!inspected.ok || !env) {
    return {
      configured: false,
      missing: inspected.issues.map((issue) => issue.name),
    };
  }

  const missing = [
    env.NEXTAUTH_SECRET ? null : "NEXTAUTH_SECRET",
    env.GITHUB_LOGIN_CLIENT_ID ? null : "GITHUB_LOGIN_CLIENT_ID",
    env.GITHUB_LOGIN_CLIENT_SECRET ? null : "GITHUB_LOGIN_CLIENT_SECRET",
    env.DEVBRIDGE_AUTH_IDENTITY_PEPPER_V1 ? null : "DEVBRIDGE_AUTH_IDENTITY_PEPPER_V1",
  ].filter((name): name is string => Boolean(name));

  if (missing.length > 0) {
    return { configured: false, missing };
  }

  const githubClientId = env.GITHUB_LOGIN_CLIENT_ID;
  const githubClientSecret = env.GITHUB_LOGIN_CLIENT_SECRET;

  if (!githubClientId || !githubClientSecret) {
    return { configured: false, missing: ["GITHUB_LOGIN_CLIENT_ID", "GITHUB_LOGIN_CLIENT_SECRET"] };
  }

  return {
    configured: true,
    githubClientId,
    githubClientSecret,
  };
}
