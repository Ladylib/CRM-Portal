import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { loadSessionUser } from "@/features/auth/server/service";
import { db } from "../db";
import { UnauthenticatedError } from "../errors";
import type { AuthContext, ClientContext, SessionUserContext, StaffContext } from "./guards";

export * from "./guards";

/**
 * Session user validated against the DB (active, not revoked) but WITHOUT the staff MFA
 * requirement. Only for the MFA enrolment flow.
 */
export const getSessionUser = cache(async (): Promise<SessionUserContext | null> => {
  const session = await auth();
  if (!session?.user?.id) return null;
  const user = await loadSessionUser(session.user.id, session.user.sv);
  if (!user) return null;
  return { userId: user.id, role: user.role, email: user.email, name: user.name };
});

/**
 * The authorisation context for this request. Call at every server boundary (server action,
 * route handler, server component that loads data) and pass it to services.
 * Throws UnauthenticatedError if there's no valid, fully-authenticated session.
 */
export const getAuthContext = cache(async (): Promise<AuthContext> => {
  const session = await auth();
  if (!session?.user?.id) throw new UnauthenticatedError();
  const user = await loadSessionUser(session.user.id, session.user.sv);
  if (!user) throw new UnauthenticatedError();

  if (user.role === "CLIENT") {
    const links = await db.clientPortalAccess.findMany({ where: { userId: user.id }, select: { clientId: true } });
    return {
      kind: "client",
      userId: user.id,
      role: "CLIENT",
      name: user.name,
      email: user.email,
      clientIds: links.map((l) => l.clientId),
    };
  }

  if (!user.mfaEnabledAt) throw new UnauthenticatedError(); // staff must complete MFA enrolment
  return { kind: "staff", userId: user.id, role: user.role, name: user.name, email: user.email };
});

/** For staff pages/layouts: redirects to login instead of throwing. */
export async function requireStaffPage(): Promise<StaffContext> {
  const ctx = await getAuthContext().catch(() => null);
  if (!ctx) redirect("/login");
  if (ctx.kind !== "staff") redirect("/portal");
  return ctx;
}

/** For portal pages/layouts. */
export async function requireClientPage(): Promise<ClientContext> {
  const ctx = await getAuthContext().catch(() => null);
  if (!ctx) redirect("/portal/login");
  if (ctx.kind !== "client") redirect("/dashboard");
  return ctx;
}
