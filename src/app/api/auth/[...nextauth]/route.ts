import NextAuth from "next-auth/next";
import type { NextRequest } from "next/server";

import { getDashboardAuthOptions } from "@/server/auth/dashboard-auth";

type AuthRouteContext = {
  params: Promise<{
    nextauth: string[];
  }>;
};

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: NextRequest, context: AuthRouteContext) {
  return NextAuth(request, context, getDashboardAuthOptions());
}

export function POST(request: NextRequest, context: AuthRouteContext) {
  return NextAuth(request, context, getDashboardAuthOptions());
}
