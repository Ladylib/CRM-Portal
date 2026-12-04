import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DueDate } from "@/features/deadlines/components/due-date";
import { getDashboard } from "@/features/deadlines/server/service";
import { ENGAGEMENT_STATUSES, STATUS_LABEL } from "@/features/engagements/workflow";
import { can, requireStaffPage } from "@/server/authz/context";

export const metadata: Metadata = { title: "Dashboard" };

type Dashboard = Awaited<ReturnType<typeof getDashboard>>;

function Panel({
  title,
  id,
  children,
  action,
}: {
  title: string;
  id: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Card role="region" aria-labelledby={id}>
      <CardHeader className="flex flex-row items-center justify-between">
        <h2 id={id} className="contents">
          <CardTitle>{title}</CardTitle>
        </h2>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function DeadlineList({ items, today, empty }: { items: Dashboard["dueSoon"]; today: Date; empty: string }) {
  if (items.length === 0) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <ul className="grid gap-3">
      {items.map((d) => (
        <li key={d.id} className="grid gap-0.5">
          <Link href={`/jobs/${d.engagement.id}`} className="font-medium underline-offset-4 hover:underline">
            {d.engagement.client.displayName} · {d.engagement.name}
          </Link>
          <span className="text-sm">
            {d.name}: <DueDate date={d.dueDate} today={today} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export default async function DashboardPage() {
  const ctx = await requireStaffPage();
  if (!can(ctx, "engagement:read")) {
    return (
      <div className="grid gap-2">
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <p className="text-muted-foreground">Welcome, {ctx.name}.</p>
      </div>
    );
  }
  const d = await getDashboard(ctx);

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <p className="text-muted-foreground">
          Welcome, {ctx.name}. {d.openJobCount} open job{d.openJobCount === 1 ? "" : "s"}
          {d.overdueCount > 0 ? (
            <>
              ,{" "}
              <strong className="text-destructive">
                {d.overdueCount} overdue deadline{d.overdueCount === 1 ? "" : "s"}
              </strong>
              .
            </>
          ) : (
            ", nothing overdue."
          )}
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title={`Overdue (${d.overdueCount})`}
          id="overdue-heading"
          action={
            <Link href="/deadlines?range=overdue" className="text-sm underline underline-offset-4">
              View all<span className="sr-only"> overdue deadlines</span>
            </Link>
          }
        >
          <DeadlineList items={d.overdue} today={d.today} empty="Nothing is overdue." />
        </Panel>
        <Panel
          title="Due in the next 14 days"
          id="due-soon-heading"
          action={
            <Link href="/deadlines?range=30" className="text-sm underline underline-offset-4">
              Calendar
            </Link>
          }
        >
          <DeadlineList items={d.dueSoon} today={d.today} empty="Nothing due in the next two weeks." />
        </Panel>

        <Panel title="Jobs by status" id="status-heading">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Jobs</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ENGAGEMENT_STATUSES.map((s) => (
                <TableRow key={s}>
                  <TableCell>
                    <Link href={`/jobs?view=table&status=${s}`} className="underline-offset-4 hover:underline">
                      {STATUS_LABEL[s]}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{d.statusCounts[s] ?? 0}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>

        <Panel title="Workload" id="workload-heading">
          <Table>
            <caption className="sr-only">Open jobs per person</caption>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead className="text-right">Preparing</TableHead>
                <TableHead className="text-right">Awaiting their review</TableHead>
                <TableHead className="text-right">Overdue</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.workload.map((w) => (
                <TableRow key={w.id}>
                  <TableCell>
                    <Link href={`/jobs?assigneeId=${w.id}`} className="underline-offset-4 hover:underline">
                      {w.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{w.preparing}</TableCell>
                  <TableCell className="text-right tabular-nums">{w.toReview}</TableCell>
                  <TableCell className={`text-right tabular-nums ${w.overdue ? "text-destructive font-semibold" : ""}`}>
                    {w.overdue}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {d.unassigned > 0 && (
            <p className="mt-3 text-sm">
              {d.unassigned} open job{d.unassigned === 1 ? " has" : "s have"} no preparer.
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
