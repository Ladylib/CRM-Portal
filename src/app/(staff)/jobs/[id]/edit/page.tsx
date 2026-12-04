import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EngagementForm } from "@/features/engagements/components/engagement-form";
import { getEngagement, listAssignableStaff } from "@/features/engagements/server/service";
import { toIsoDate } from "@/lib/dates";
import { can, requireStaffPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "Edit job" };

export default async function EditJobPage({ params }: PageProps<"/jobs/[id]/edit">) {
  const { id } = await params;
  const ctx = await requireStaffPage();
  if (!can(ctx, "engagement:write")) notFound();
  const [e, assignees] = await Promise.all([orNotFound(getEngagement(ctx, id)), listAssignableStaff(ctx)]);
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">Edit {e.name}</h1>
      <EngagementForm
        mode="edit"
        engagementId={e.id}
        locked={e.status === "FILED" || e.status === "CLOSED"}
        assignees={assignees}
        values={{
          name: e.name,
          periodStart: toIsoDate(e.periodStart),
          periodEnd: toIsoDate(e.periodEnd),
          preparerId: e.preparerId ?? "",
          reviewerId: e.reviewerId ?? "",
          partnerId: e.partnerId ?? "",
        }}
      />
    </div>
  );
}
