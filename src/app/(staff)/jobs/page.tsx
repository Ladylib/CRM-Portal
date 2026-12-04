import type { Metadata } from "next";
import Link from "next/link";
import { selectClass } from "@/components/select-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DueDate } from "@/features/deadlines/components/due-date";
import { Board } from "@/features/engagements/components/board";
import { StatusBadge } from "@/features/engagements/components/status-badge";
import { EngagementListQuerySchema, type EngagementListQuery } from "@/features/engagements/schemas";
import { getBoard, listAssignableStaff, listEngagements, listFormTypes } from "@/features/engagements/server/service";
import { ENGAGEMENT_STATUSES, STATUS_LABEL } from "@/features/engagements/workflow";
import { cn } from "@/lib/utils";
import { can, requireStaffPage } from "@/server/authz/context";
import { firmToday } from "@/server/today";

export const metadata: Metadata = { title: "Jobs" };

function tableHref(query: EngagementListQuery, page: number) {
  const params = new URLSearchParams({ view: "table" });
  for (const [k, v] of Object.entries({ ...query, page })) {
    if (v === undefined || v === "" || v === false || (k === "page" && v === 1)) continue;
    params.set(k, v === true ? "1" : String(v));
  }
  return `/jobs?${params}`;
}

export default async function JobsPage({ searchParams }: PageProps<"/jobs">) {
  const ctx = await requireStaffPage();
  const params = await searchParams;
  const view = params.view === "table" ? "table" : "board";
  const query = EngagementListQuerySchema.parse(params);
  const staff = await listAssignableStaff(ctx);
  const today = firmToday();

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">Jobs</h1>
        <div className="flex gap-2">
          <nav aria-label="Job views" className="flex rounded-lg border p-0.5 text-sm">
            {(["board", "table"] as const).map((v) => (
              <Link
                key={v}
                href={v === "board" ? "/jobs" : "/jobs?view=table"}
                aria-current={view === v ? "page" : undefined}
                className={cn(
                  "rounded-md px-3 py-1",
                  view === v ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                )}
              >
                {v === "board" ? "Board" : "Table"}
              </Link>
            ))}
          </nav>
          {can(ctx, "engagement:write") && (
            <Link href="/jobs/new" className={buttonVariants()}>
              New job
            </Link>
          )}
        </div>
      </div>

      <form method="get" role="search" aria-label="Filter jobs" className="flex flex-wrap items-end gap-3">
        {view === "table" && <input type="hidden" name="view" value="table" />}
        <div className="grid gap-1.5">
          <Label htmlFor="q">Search</Label>
          <Input
            id="q"
            name="q"
            type="search"
            defaultValue={query.q}
            placeholder="Client or job name"
            className="w-56"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="assigneeId">Assigned to</Label>
          <select id="assigneeId" name="assigneeId" defaultValue={query.assigneeId ?? ""} className={selectClass}>
            <option value="">Anyone</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        {view === "table" && <TableFilters query={query} ctx={ctx} />}
        <Button type="submit" variant="outline">
          Apply
        </Button>
      </form>

      {view === "board" ? (
        <BoardView ctx={ctx} query={query} today={today} />
      ) : (
        <TableView ctx={ctx} query={query} today={today} />
      )}
    </div>
  );
}

type ViewProps = { ctx: Awaited<ReturnType<typeof requireStaffPage>>; query: EngagementListQuery; today: Date };

async function TableFilters({ query, ctx }: Omit<ViewProps, "today">) {
  const formTypes = await listFormTypes(ctx);
  return (
    <>
      <div className="grid gap-1.5">
        <Label htmlFor="status">Status</Label>
        <select id="status" name="status" defaultValue={query.status ?? ""} className={selectClass}>
          <option value="">Any status</option>
          {ENGAGEMENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="formTypeId">Form</Label>
        <select id="formTypeId" name="formTypeId" defaultValue={query.formTypeId ?? ""} className={selectClass}>
          <option value="">Any form</option>
          {formTypes.map((f) => (
            <option key={f.id} value={f.id}>
              {f.code}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="taxYear">Year</Label>
        <Input
          id="taxYear"
          name="taxYear"
          type="number"
          min={2000}
          max={2100}
          defaultValue={query.taxYear}
          className="w-24"
        />
      </div>
      <div className="flex items-center gap-2 pb-1.5">
        <input
          id="includeClosed"
          name="includeClosed"
          type="checkbox"
          value="1"
          defaultChecked={query.includeClosed}
          className="size-4"
        />
        <Label htmlFor="includeClosed">Include closed</Label>
      </div>
    </>
  );
}

async function BoardView({ ctx, query, today }: ViewProps) {
  const { cards, truncated } = await getBoard(ctx, { assigneeId: query.assigneeId, q: query.q });
  return (
    <>
      {truncated && (
        <p className="text-muted-foreground text-sm">
          Showing the 500 most recently updated jobs. Filter to narrow the board.
        </p>
      )}
      <Board
        cards={cards}
        today={today}
        userId={ctx.userId}
        canWrite={can(ctx, "engagement:write")}
        canSignoff={can(ctx, "engagement:signoff")}
      />
    </>
  );
}

async function TableView({ ctx, query, today }: ViewProps) {
  const result = await listEngagements(ctx, query);
  return (
    <div className="grid gap-4">
      <p className="text-muted-foreground text-sm" aria-live="polite">
        {result.total} job{result.total === 1 ? "" : "s"}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Client</TableHead>
            <TableHead>Job</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Preparer</TableHead>
            <TableHead>Reviewer</TableHead>
            <TableHead>Next deadline</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {result.items.length === 0 && (
            <TableRow>
              <TableCell colSpan={6} className="text-muted-foreground">
                No jobs match these filters.
              </TableCell>
            </TableRow>
          )}
          {result.items.map((e) => (
            <TableRow key={e.id}>
              <TableCell>
                <Link href={`/clients/${e.client.id}`} className="underline-offset-4 hover:underline">
                  {e.client.displayName}
                </Link>
              </TableCell>
              <TableCell>
                <Link href={`/jobs/${e.id}`} className="font-medium underline underline-offset-4">
                  {e.name}
                </Link>
              </TableCell>
              <TableCell>
                <StatusBadge status={e.status} />
              </TableCell>
              <TableCell>{e.preparer?.name ?? "—"}</TableCell>
              <TableCell>{e.reviewer?.name ?? "—"}</TableCell>
              <TableCell>
                {e.nextDeadline ? (
                  <span className="grid">
                    <span className="text-muted-foreground text-xs">{e.nextDeadline.name}</span>
                    <DueDate date={e.nextDeadline.dueDate} today={today} />
                  </span>
                ) : (
                  "—"
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {result.pageCount > 1 && (
        <nav aria-label="Pagination" className="flex items-center gap-4 text-sm">
          {result.page > 1 && <Link href={tableHref(query, result.page - 1)}>Previous</Link>}
          <span>
            Page {result.page} of {result.pageCount}
          </span>
          {result.page < result.pageCount && <Link href={tableHref(query, result.page + 1)}>Next</Link>}
        </nav>
      )}
    </div>
  );
}
