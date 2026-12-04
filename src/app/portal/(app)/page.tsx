import type { Metadata } from "next";
import { listMyClients } from "@/features/portal/server/service";
import { requireClientPage } from "@/server/authz/context";

export const metadata: Metadata = { title: "Home" };

export default async function PortalHome() {
  const ctx = await requireClientPage();
  const clients = await listMyClients(ctx);

  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-semibold">Welcome, {ctx.name}</h1>
      <section aria-labelledby="accounts-heading" className="grid gap-2">
        <h2 id="accounts-heading" className="text-lg font-medium">
          Your accounts
        </h2>
        {clients.length === 0 ? (
          <p className="text-muted-foreground">No accounts are linked to your login yet.</p>
        ) : (
          <ul className="list-disc pl-5">
            {clients.map((c) => (
              <li key={c.id}>{c.displayName}</li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-sm text-muted-foreground">Documents, messages and invoices arrive in later phases.</p>
    </div>
  );
}
