import type { Metadata } from "next";
import { Section } from "@/components/section";
import { DocumentList } from "@/features/documents/components/document-list";
import { groupDocuments, listClientDocuments } from "@/features/documents/server/service";
import { listMyClients } from "@/features/portal/server/service";
import { requireClientPage } from "@/server/authz/context";

export const metadata: Metadata = { title: "Documents" };

export default async function PortalDocumentsPage() {
  const ctx = await requireClientPage();
  const clients = await listMyClients(ctx);
  const perClient = await Promise.all(
    clients.map(async (c) => ({ client: c, years: groupDocuments(await listClientDocuments(ctx, c.id)) })),
  );

  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">Documents</h1>
      {perClient.length === 0 && <p className="text-muted-foreground">No accounts are linked to your login yet.</p>}
      {perClient.map(({ client, years }) => (
        <Section key={client.id} title={client.displayName} id={`client-${client.id}`}>
          {years.length === 0 ? (
            <p className="text-muted-foreground text-sm">No documents yet.</p>
          ) : (
            <div className="grid gap-4">
              {years.map((year) => {
                const yearId = `y-${client.id}-${year.taxYear ?? "general"}`;
                return (
                  <section key={yearId} aria-labelledby={yearId} className="grid gap-2">
                    <h3 id={yearId} className="font-medium">
                      {year.taxYear ? `Tax year ending ${year.taxYear}` : "General"}
                    </h3>
                    {year.categories.map((cat) => (
                      <div key={cat.name} className="grid gap-1">
                        <h4 className="text-muted-foreground text-sm">{cat.name}</h4>
                        <DocumentList documents={cat.documents} />
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>
          )}
        </Section>
      ))}
    </div>
  );
}
