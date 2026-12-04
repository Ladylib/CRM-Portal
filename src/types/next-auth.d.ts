import type { DefaultSession } from "next-auth";
import type { Role } from "@/generated/prisma/enums";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: Role;
      /** MFA enrolled (always true for clients, who don't use MFA in the MVP). */
      mfa: boolean;
      sv: number;
    } & DefaultSession["user"];
  }

  interface User {
    role?: Role;
    mfa?: boolean;
    sv?: number;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    uid: string;
    role: Role;
    mfa: boolean;
    sv: number;
  }
}
