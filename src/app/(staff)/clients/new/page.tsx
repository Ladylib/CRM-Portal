import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ClientForm } from "@/features/clients/components/client-form";
import { createClientAction } from "@/features/clients/server/actions";
import { getClientFormOptions } from "@/features/clients/server/service";
import { can, requireStaffPage } from "@/server/authz/context";

export const metadata: Metadata = { title: "New client" };

export default async function NewClientPage() {
  const ctx = await requireStaffPage();
  if (!can(ctx, "client:write")) notFound();
  const options = await getClientFormOptions(ctx);
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">New client</h1>
      <ClientForm action={createClientAction} options={options} cancelHref="/clients" />
    </div>
  );
}
