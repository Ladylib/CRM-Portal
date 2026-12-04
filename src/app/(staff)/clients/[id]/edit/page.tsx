import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ClientForm } from "@/features/clients/components/client-form";
import { ContactForm } from "@/features/clients/components/contact-form";
import { updateClientAction, updateContactAction } from "@/features/clients/server/actions";
import { getClientFormOptions, getClientProfile } from "@/features/clients/server/service";
import { can, requireStaffPage } from "@/server/authz/context";
import { orNotFound } from "@/server/not-found";

export const metadata: Metadata = { title: "Edit client" };

export default async function EditClientPage({ params }: PageProps<"/clients/[id]/edit">) {
  const { id } = await params;
  const ctx = await requireStaffPage();
  if (!can(ctx, "client:writeContact")) notFound();
  const client = await orNotFound(getClientProfile(ctx, id));
  const cancelHref = `/clients/${client.id}`;

  // Admins may only edit contact details.
  if (!can(ctx, "client:write")) {
    return (
      <div className="grid gap-6">
        <h1 className="text-2xl font-semibold">Edit contact details – {client.displayName}</h1>
        <ContactForm action={updateContactAction.bind(null, client.id)} initial={client} cancelHref={cancelHref} />
      </div>
    );
  }

  const options = await getClientFormOptions(ctx);
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">Edit {client.displayName}</h1>
      <ClientForm
        action={updateClientAction.bind(null, client.id)}
        options={options}
        cancelHref={cancelHref}
        initial={{
          ...client,
          dateOfBirth: client.dateOfBirth ? client.dateOfBirth.toISOString().slice(0, 10) : null,
        }}
      />
    </div>
  );
}
