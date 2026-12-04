import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { selectClass } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { EngagementForm } from "@/features/engagements/components/engagement-form";
import { getNewEngagementOptions, listClientChoices } from "@/features/engagements/server/service";
import { requireStaffPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "New job" };

export default async function NewJobPage({ searchParams }: PageProps<"/jobs/new">) {
  const ctx = await requireStaffPage();
  const clientId = z.cuid().safeParse((await searchParams).clientId);

  if (!clientId.success) {
    const clients = await listClientChoices(ctx);
    return (
      <div className="grid max-w-xl gap-6">
        <h1 className="text-2xl font-semibold">New job</h1>
        <form method="get" className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="clientId">Client</Label>
            <select id="clientId" name="clientId" required className={selectClass} defaultValue="">
              <option value="" disabled>
                Choose a client
              </option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" className="justify-self-start">
            Continue
          </Button>
        </form>
      </div>
    );
  }

  const options = await orNotFound(getNewEngagementOptions(ctx, clientId.data));
  return (
    <div className="grid gap-6">
      <div className="grid gap-2">
        <Link href={`/clients/${options.client.id}`} className="text-sm underline-offset-4 hover:underline">
          ← {options.client.displayName}
        </Link>
        <h1 className="text-2xl font-semibold">New job</h1>
      </div>
      {options.client.archived ? (
        <p>This client is archived. Restore it before adding a job.</p>
      ) : options.formTypes.length === 0 ? (
        <p>No forms are set up for this type of client in its jurisdiction.</p>
      ) : (
        <EngagementForm
          mode="create"
          client={options.client}
          taxYearEnd={options.taxYearEnd}
          formTypes={options.formTypes}
          assignees={options.assignees}
          defaultTaxYear={options.defaultTaxYear}
        />
      )}
    </div>
  );
}
