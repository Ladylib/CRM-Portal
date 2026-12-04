import type { Prisma } from "@/generated/prisma/client";
import type { AuthContext } from "./guards";

/**
 * Combine scopes with other filters using `AND: [filter, scope]`, never by spreading: a spread
 * scope and a filter on the same field (`id`, `clientId`) silently overwrite each other.
 *
 * Record-level scoping for anything client-owned. Every query a CLIENT-role user can reach must
 * include this in its `where`, so a forged ID can never return another client's data.
 * Staff get an empty filter (role permissions are checked separately).
 */
export function clientScope(ctx: AuthContext): Prisma.ClientWhereInput {
  return ctx.kind === "staff" ? {} : { id: { in: [...ctx.clientIds] } };
}

/**
 * Jobs a user may reach. Portal users see jobs of their linked, non-archived clients only
 * (archived clients disappear from the portal entirely).
 */
export function engagementScope(ctx: AuthContext): Prisma.EngagementWhereInput {
  return ctx.kind === "staff" ? {} : { clientId: { in: [...ctx.clientIds] }, client: { status: { not: "ARCHIVED" } } };
}

/**
 * Documents a user may see. Portal users only see documents shared with them, on linked
 * non-archived clients. Deleted documents are hidden from everyone.
 */
export function documentScope(ctx: AuthContext): Prisma.DocumentWhereInput {
  return ctx.kind === "staff"
    ? { deletedAt: null }
    : {
        deletedAt: null,
        visibleToClient: true,
        clientId: { in: [...ctx.clientIds] },
        client: { status: { not: "ARCHIVED" } },
      };
}

/** The same scope for models that reference a client through `clientId`. */
export function clientIdScope(ctx: AuthContext): { clientId?: { in: string[] } } {
  return ctx.kind === "staff" ? {} : { clientId: { in: [...ctx.clientIds] } };
}
