import type { Metadata } from "next";
import Link from "next/link";
import { selectClass } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DueDate } from "@/features/deadlines/components/due-date";
import {
  DEADLINE_KIND_LABEL,
  DEADLINE_KINDS,
  DEADLINE_RANGE_LABEL,
  DEADLINE_RANGES,
  DEADLINE_STATUS_LABEL,
  DeadlineQuerySchema,
  type DeadlineQuery,
} from "@/features/deadlines/schemas";
import { listDeadlines } from "@/features/deadlines/server/service";
import { listAssignableStaff } from "@/features/engagements/server/service";
import { addDays, addMonths, formatDate, toIsoDate, utcDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { requireStaffPage } from "@/server/authz/context";

export const metadata: Metadata = { title: "Deadlines" };

type Item = Awaited<ReturnType<typeof listDeadlines>>["items"][number];

const monthFmt = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const ym = (d: Date) => toIsoDate(d).slice(0, 7);

function href(query: DeadlineQuery, patch: Partial<DeadlineQuery>) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...query, ...patch })) if (v) params.set(k, String(v));
  return `/deadlines?${params}`;
}

export default async function DeadlinesPage({ searchParams }: PageProps<"/deadlines">) {
  const ctx = await requireStaffPage();
  const query = DeadlineQuerySchema.parse(await searchParams);
  const [data, staff] = await Promise.all([listDeadlines(ctx, query), listAssignableStaff(ctx)]);

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">Deadlines</h1>
        <nav aria-label="Calendar views" className="flex rounded-lg border p-0.5 text-sm">
          {(["list", "month"] as const).map((v) => (
            <Link
              key={v}
              href={href(query, { view: v })}
              aria-current={query.view === v ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1",
                query.view === v ? "bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              {v === "list" ? "List" : "Month"}
            </Link>
          ))}
        </nav>
      </div>

      <form method="get" role="search" aria-label="Filter deadlines" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="view" value={query.view} />
        {query.view === "month" ? (
          <input type="hidden" name="month" value={query.month ?? ym(data.monthStart!)} />
        ) : (
          <div className="grid gap-1.5">
            <Label htmlFor="range">Show</Label>
            <select id="range" name="range" defaultValue={query.range} className={selectClass}>
              {DEADLINE_RANGES.map((r) => (
                <option key={r} value={r}>
                  {DEADLINE_RANGE_LABEL[r]}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="kind">Type</Label>
          <select id="kind" name="kind" defaultValue={query.kind ?? ""} className={selectClass}>
            <option value="">All types</option>
            {DEADLINE_KINDS.map((k) => (
              <option key={k} value={k}>
                {DEADLINE_KIND_LABEL[k]}
              </option>
            ))}
          </select>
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
        <Button type="submit" variant="outline">
          Apply
        </Button>
      </form>

      {data.truncated && (
        <p className="text-muted-foreground text-sm">
          Showing the first 500 deadlines. Narrow the filters to see more.
        </p>
      )}

      {query.view === "month" ? (
        <MonthView items={data.items} monthStart={data.monthStart!} today={data.today} query={query} />
      ) : (
        <ListView items={data.items} today={data.today} />
      )}
    </div>
  );
}

function JobLink({ d }: { d: Item }) {
  return (
    <Link href={`/jobs/${d.engagement.id}`} className="underline-offset-4 hover:underline">
      {d.engagement.client.displayName} <span className="text-muted-foreground">· {d.engagement.name}</span>
    </Link>
  );
}

function ListView({ items, today }: { items: Item[]; today: Date }) {
  if (items.length === 0) return <p className="text-muted-foreground">No deadlines in this range.</p>;
  return (
    <Table>
      <caption className="sr-only">Deadlines, earliest first</caption>
      <TableHeader>
        <TableRow>
          <TableHead>Due</TableHead>
          <TableHead>Deadline</TableHead>
          <TableHead>Client and job</TableHead>
          <TableHead>Preparer</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((d) => (
          <TableRow key={d.id} className={cn(d.overdue && "bg-destructive/5")}>
            <TableCell>
              <DueDate date={d.dueDate} today={today} done={d.status !== "OPEN"} />
            </TableCell>
            <TableCell>
              {d.name} <span className="text-muted-foreground text-xs">({DEADLINE_KIND_LABEL[d.kind]})</span>
            </TableCell>
            <TableCell>
              <JobLink d={d} />
            </TableCell>
            <TableCell>{d.engagement.preparer?.name ?? "—"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function MonthView({
  items,
  monthStart,
  today,
  query,
}: {
  items: Item[];
  monthStart: Date;
  today: Date;
  query: DeadlineQuery;
}) {
  // Weeks start on Monday; pad to whole weeks.
  const offset = (monthStart.getUTCDay() + 6) % 7;
  const gridStart = addDays(monthStart, -offset);
  const nextMonth = addMonths(monthStart, 1);
  const weeks: Date[][] = [];
  for (let day = gridStart; day < nextMonth || weeks.at(-1)?.length !== 7; day = addDays(day, 1)) {
    if (!weeks.length || weeks.at(-1)!.length === 7) weeks.push([]);
    weeks.at(-1)!.push(day);
  }
  const byDay = new Map<string, Item[]>();
  for (const d of items) byDay.set(toIsoDate(d.dueDate), [...(byDay.get(toIsoDate(d.dueDate)) ?? []), d]);
  const thisMonth = utcDate(today.getUTCFullYear(), today.getUTCMonth() + 1, 1);

  return (
    <div className="grid gap-3">
      <nav aria-label="Months" className="flex items-center gap-4">
        <Link
          href={href(query, { month: ym(addMonths(monthStart, -1)) })}
          className="underline-offset-4 hover:underline"
        >
          ← Previous<span className="sr-only"> month</span>
        </Link>
        <h2 className="text-lg font-semibold" aria-live="polite">
          {monthFmt.format(monthStart)}
        </h2>
        <Link href={href(query, { month: ym(nextMonth) })} className="underline-offset-4 hover:underline">
          Next<span className="sr-only"> month</span> →
        </Link>
        {ym(monthStart) !== ym(thisMonth) && (
          <Link href={href(query, { month: ym(thisMonth) })} className="text-sm underline underline-offset-4">
            This month
          </Link>
        )}
      </nav>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[48rem] table-fixed border-collapse text-sm">
          <caption className="sr-only">Deadlines in {monthFmt.format(monthStart)}</caption>
          <thead>
            <tr>
              {WEEKDAYS.map((w) => (
                <th key={w} scope="col" className="text-muted-foreground border-b p-1 text-left font-medium">
                  {w}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={toIsoDate(week[0]!)}>
                {week.map((day) => {
                  const inMonth = day >= monthStart && day < nextMonth;
                  const isToday = day.getTime() === today.getTime();
                  const dayItems = byDay.get(toIsoDate(day)) ?? [];
                  return (
                    <td
                      key={toIsoDate(day)}
                      className={cn("h-24 border p-1 align-top", !inMonth && "bg-muted/40 text-muted-foreground")}
                    >
                      <div className={cn("mb-1 text-xs", isToday && "font-bold")}>
                        <time dateTime={toIsoDate(day)} aria-label={formatDate(day)}>
                          {day.getUTCDate()}
                        </time>
                        {isToday && <span className="bg-primary text-primary-foreground ml-1 rounded px-1">Today</span>}
                      </div>
                      {dayItems.length > 0 && (
                        <ul className="grid gap-1">
                          {dayItems.map((d) => (
                            <li key={d.id}>
                              <Link
                                href={`/jobs/${d.engagement.id}`}
                                className={cn(
                                  "hover:bg-muted block rounded border px-1 py-0.5 text-xs leading-tight",
                                  d.overdue && "border-destructive/50 bg-destructive/5",
                                  d.status !== "OPEN" && "text-muted-foreground line-through",
                                )}
                              >
                                <span className="font-medium">{d.engagement.client.displayName}</span>: {d.name}
                                {d.overdue ? <span className="sr-only"> (overdue)</span> : null}
                                {d.status !== "OPEN" ? (
                                  <span className="sr-only"> ({DEADLINE_STATUS_LABEL[d.status]})</span>
                                ) : null}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground text-sm">
        Overdue items are highlighted in red; completed or waived ones are struck through.
      </p>
    </div>
  );
}
