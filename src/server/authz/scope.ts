import type { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "./guards";

/**
 * Record-level scoping for anything client-owned. Every query a CLIENT-role user can reach must
 * include this in its `where`, so a forged ID can never return another client's data.
 * Staff get an empty filter (role permissions are checked separately).
 */
export function clientScope(ctx: AuthContext): Prisma.ClientWhereInput {
  return ctx.kind === "staff" ? {} : { id: { in: [...ctx.clientIds] } };
}

/** The same scope for models that reference a client through `clientId`. */
export function clientIdScope(ctx: AuthContext): { clientId?: { in: string[] } } {
  return ctx.kind === "staff" ? {} : { clientId: { in: [...ctx.clientIds] } };
}
