import type { NextAuthConfig } from "next-auth";

/**
 * Provider-free Auth.js config shared by the proxy (route gating) and the full instance in
 * auth.ts. The proxy only decodes the JWT; authoritative checks (user active, session not
 * revoked, MFA, record-level access) happen server-side in getAuthContext().
 */
export const authConfig = {
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  pages: { signIn: "/login" },
  providers: [],
  callbacks: {
    session({ session, token }) {
      if (token.uid) {
        session.user.id = token.uid;
        session.user.role = token.role;
        session.user.mfa = token.mfa;
        session.user.sv = token.sv;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
