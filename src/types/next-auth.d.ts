import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session extends DefaultSession {
    devbridgeAuth?: {
      provider: string;
      subjectHash: string;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    devbridgeAuthProvider?: string;
    devbridgeAuthSubjectHash?: string;
  }
}
