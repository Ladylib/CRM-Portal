import { ForbiddenError } from "../errors";
import { roleHas, type Permission } from "./permissions";

export type StaffRole = "PARTNER" | "PREPARER" | "ADMIN";

/** Fully-authorised staff member (MFA enrolled, session valid). */
export type StaffContext = {
  kind: "staff";
  userId: string;
  role: StaffRole;
  name: string;
  email: string;
};

/** Portal user; may only ever see the clients in `clientIds`. */
export type ClientContext = {
  kind: "client";
  userId: string;
  role: "CLIENT";
  name: string;
  email: string;
  clientIds: readonly string[];
};

export type AuthContext = StaffContext | ClientContext;

/** Signed-in user whose session is valid, before the MFA requirement is checked (MFA setup only). */
export type SessionUserContext = { userId: string; role: AuthContext["role"]; email: string; name: string };

export function can(ctx: AuthContext, permission: Permission): boolean {
  return roleHas(ctx.role, permission);
}

export function assertCan(ctx: AuthContext, permission: Permission): void {
  if (!can(ctx, permission)) throw new ForbiddenError();
}

export function assertStaff(ctx: AuthContext): asserts ctx is StaffContext {
  if (ctx.kind !== "staff") throw new ForbiddenError();
}

/**
 * Record-level check for anything owned by a client. Staff pass (role checks are separate);
 * portal users must be linked to the client.
 */
export function canAccessClient(ctx: AuthContext, clientId: string): boolean {
  return ctx.kind === "staff" || ctx.clientIds.includes(clientId);
}
