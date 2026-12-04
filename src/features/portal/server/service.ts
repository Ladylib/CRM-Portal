import "server-only";
import type { ClientContext } from "@/server/authz/guards";
import { db } from "@/server/db";

/** Client records the portal user is linked to. Scoped by ctx.clientIds; never by input. */
export function listMyClients(ctx: ClientContext) {
  return db.client.findMany({
    where: { id: { in: [...ctx.clientIds] } },
    select: { id: true, displayName: true },
    orderBy: { displayName: "asc" },
  });
}
