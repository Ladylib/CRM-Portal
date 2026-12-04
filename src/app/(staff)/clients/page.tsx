import type { Metadata } from "next";
import Link from "next/link";
import { selectClass } from "@/components/select-field";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TaxIdLookup } from "@/features/clients/components/tax-id-lookup";
import {
  CLIENT_STATUSES,
  CLIENT_STATUS_LABEL,
  CLIENT_TYPES,
  CLIENT_TYPE_LABEL,
  ClientListQuerySchema,
  type ClientListQuery,
} from "@/features/clients/schemas";
import { getClientFormOptions, listClients } from "@/features/clients/server/service";
import { can, requireStaffPage } from "@/server/authz/context";

export const metadata: Metadata = { title: "Clients" };

function pageHref(query: ClientListQuery, page: number) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...query, page })) {
    if (v !== undefined && v !== "" && !(k === "page" && v === 1)) params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `/clients?${s}` : "/clients";
}

export default async function ClientsPage({ searchParams }: PageProps<"/clients">) {
  const ctx = await requireStaffPage();
  const query = ClientListQuerySchema.parse(await searchParams);
  const [result, options] = await Promise.all([listClients(ctx, query), getClientFormOptions(ctx)]);
  const filtered = Boolean(query.q || query.type || query.status || query.tagId || query.managerId);

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">Clients</h1>
        <div className="flex flex-wrap items-start gap-4">
          {can(ctx, "client:readSensitive") && <TaxIdLookup />}
          {can(ctx, "client:write") && (
            <Link href="/clients/new" className={buttonVariants({ className: "mt-6" })}>
              New client
            </Link>
          )}
        </div>
      </div>

      <form method="get" role="search" aria-label="Filter clients" className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="q">Search</Label>
          <Input
            id="q"
            name="q"
            type="search"
            defaultValue={query.q}
            placeholder="Name, email or company no."
            className="w-64"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="type">Type</Label>
          <select id="type" name="type" defaultValue={query.type ?? ""} className={selectClass}>
            <option value="">All types</option>
            {CLIENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {CLIENT_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="status">Status</Label>
          <select id="status" name="status" defaultValue={query.status ?? ""} className={selectClass}>
            <option value="">All except archived</option>
            {CLIENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {CLIENT_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="tagId">Tag</Label>
          <select id="tagId" name="tagId" defaultValue={query.tagId ?? ""} className={selectClass}>
            <option value="">Any tag</option>
            {options.tags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="managerId">Manager</Label>
          <select id="managerId" name="managerId" defaultValue={query.managerId ?? ""} className={selectClass}>
            <option value="">Anyone</option>
            {options.managers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline">
          Apply
        </Button>
        {filtered && (
          <Link href="/clients" className="self-center text-sm underline underline-offset-4">
            Clear filters
          </Link>
        )}
      </form>

      <p className="text-muted-foreground text-sm" role="status">
        {result.total === 1 ? "1 client" : `${result.total} clients`}
        {filtered ? " match these filters" : ""}
      </p>

      {result.items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Name</TableHead>
              <TableHead scope="col">Type</TableHead>
              <TableHead scope="col">Tax ID</TableHead>
              <TableHead scope="col">Tags</TableHead>
              <TableHead scope="col">Manager</TableHead>
              <TableHead scope="col">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <Link href={`/clients/${c.id}`} className="font-medium underline-offset-4 hover:underline">
                    {c.displayName}
                  </Link>
                  {c.email && <div className="text-muted-foreground text-xs">{c.email}</div>}
                </TableCell>
                <TableCell>{CLIENT_TYPE_LABEL[c.type]}</TableCell>
                <TableCell className="font-mono">{c.taxIdLast4 ? `••••${c.taxIdLast4}` : "—"}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {c.tags.map(({ tag }) => (
                      <Badge key={tag.id} variant="secondary">
                        {tag.name}
                      </Badge>
                    ))}
                  </div>
                </TableCell>
                <TableCell>{c.manager?.name ?? "—"}</TableCell>
                <TableCell>{CLIENT_STATUS_LABEL[c.status]}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {result.pageCount > 1 && (
        <nav aria-label="Pagination" className="flex items-center gap-4 text-sm">
          {result.page > 1 ? (
            <Link href={pageHref(query, result.page - 1)}>Previous</Link>
          ) : (
            <span aria-hidden>Previous</span>
          )}
          <span>
            Page {result.page} of {result.pageCount}
          </span>
          {result.page < result.pageCount ? (
            <Link href={pageHref(query, result.page + 1)}>Next</Link>
          ) : (
            <span aria-hidden>Next</span>
          )}
        </nav>
      )}
    </div>
  );
}
