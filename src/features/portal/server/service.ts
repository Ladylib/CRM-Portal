import "server-only";
import type { ClientContext } from "@/server/authz/guards";
import { clientScope, engagementScope } from "@/server/authz/scope";
import { db } from "@/server/db";
import { NotFoundError } from "@/server/errors";
import { loadJob } from "./access";

/** Client records the portal user is linked to. Scoped by ctx.clientIds; never by input. */
export function listMyClients(ctx: ClientContext) {
  return db.client.findMany({
    where: { AND: [clientScope(ctx), { status: { not: "ARCHIVED" } }] },
    select: { id: true, displayName: true },
    orderBy: { displayName: "asc" },
  });
}

/** Jobs across the user's accounts, newest first, with outstanding-item counts. */
export async function listMyJobs(ctx: ClientContext) {
  const jobs = await db.engagement.findMany({
    where: engagementScope(ctx),
    orderBy: [{ taxYear: "desc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      status: true,
      taxYear: true,
      clientId: true,
      formType: { select: { name: true } },
      docRequests: {
        where: { status: "OPEN" },
        select: { items: { where: { status: { in: ["PENDING", "REJECTED"] } }, select: { id: true } } },
      },
    },
  });
  return jobs.map(({ docRequests, ...j }) => ({
    ...j,
    outstandingItems: docRequests.reduce((n, r) => n + r.items.length, 0),
  }));
}

/** One job, as clients see it: no internal assignments, sign-offs or notes. */
export async function getMyJob(ctx: ClientContext, engagementId: string) {
  await loadJob(ctx, engagementId);
  const job = await db.engagement.findFirst({
    where: { AND: [{ id: engagementId }, engagementScope(ctx)] },
    select: {
      id: true,
      name: true,
      status: true,
      taxYear: true,
      periodStart: true,
      periodEnd: true,
      filedAt: true,
      client: { select: { id: true, displayName: true } },
      formType: { select: { name: true } },
      preparer: { select: { name: true } },
      // Only filing deadlines matter to clients; payment dates come with their own letters.
      deadlines: {
        where: { status: "OPEN", kind: "FILING" },
        orderBy: { dueDate: "asc" },
        take: 1,
        select: { name: true, dueDate: true },
      },
    },
  });
  if (!job) throw new NotFoundError("Job");
  return job;
}

/** A linked client, for the portal's documents page. */
export async function getMyClient(ctx: ClientContext, clientId: string) {
  const client = await db.client.findFirst({
    where: { AND: [{ id: clientId }, clientScope(ctx), { status: { not: "ARCHIVED" } }] },
    select: { id: true, displayName: true },
  });
  if (!client) throw new NotFoundError("Client");
  return client;
}
