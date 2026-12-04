import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authConfig } from "./auth.config";
import { LoginSchema } from "./features/auth/schemas";
import { authenticate, loadSessionUser } from "./features/auth/server/service";
import { recordAudit } from "./features/audit/server/audit";
import { getRequestMeta } from "./server/request-meta";

class InvalidLogin extends CredentialsSignin {
  code = "invalid";
}
class AccountLocked extends CredentialsSignin {
  code = "locked";
}
class MfaRequired extends CredentialsSignin {
  code = "mfa_required";
}
class MfaInvalid extends CredentialsSignin {
  code = "mfa_invalid";
}

const errors = { invalid: InvalidLogin, locked: AccountLocked, mfa_required: MfaRequired, mfa_invalid: MfaInvalid };

export const { handlers, auth, signIn, signOut, unstable_update } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: { email: {}, password: {}, otp: {} },
      async authorize(raw) {
        const parsed = LoginSchema.safeParse(raw);
        if (!parsed.success) throw new InvalidLogin();
        const result = await authenticate(parsed.data, await getRequestMeta());
        if (!result.ok) throw new errors[result.reason]();
        const u = result.user;
        // Portal users don't enrol MFA in the MVP; treat them as satisfied.
        return { id: u.id, name: u.name, email: u.email, role: u.role, sv: u.sessionVersion, mfa: u.role === "CLIENT" || u.mfaEnabled };
      },
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,
    async jwt({ token, user, trigger }) {
      if (user?.id && user.role !== undefined) {
        token.uid = user.id;
        token.role = user.role;
        token.sv = user.sv ?? 0;
        token.mfa = user.mfa ?? false;
      } else if (trigger === "update" && token.uid) {
        // Never trust client-supplied update data: re-read from the database.
        const fresh = await loadSessionUser(token.uid, token.sv);
        if (!fresh) return null;
        token.role = fresh.role;
        token.mfa = fresh.role === "CLIENT" || Boolean(fresh.mfaEnabledAt);
      }
      return token;
    },
  },
  events: {
    async signOut(message) {
      const token = "token" in message ? message.token : null;
      if (token?.uid) {
        await recordAudit({ action: "auth.logout", actorId: token.uid, actorRole: token.role });
      }
    },
  },
});
