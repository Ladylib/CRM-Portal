import { cn } from "@/lib/utils";
import { daysBetween, formatDate, toIsoDate } from "@/lib/dates";

/**
 * A due date with its urgency in words ("Overdue by 3 days", "Due in 5 days"). Overdue is said in
 * text, not just colour, so it reaches screen-reader and colour-blind users.
 */
export function DueDate({
  date,
  today,
  done = false,
  className,
}: {
  date: Date;
  today: Date;
  done?: boolean;
  className?: string;
}) {
  const days = daysBetween(today, date);
  const overdue = !done && days < 0;
  const relative = done
    ? null
    : days < 0
      ? `Overdue by ${-days} day${days === -1 ? "" : "s"}`
      : days === 0
        ? "Due today"
        : days <= 30
          ? `Due in ${days} day${days === 1 ? "" : "s"}`
          : null;
  return (
    <span className={cn("inline-flex flex-wrap items-baseline gap-x-2", className)}>
      <time dateTime={toIsoDate(date)}>{formatDate(date)}</time>
      {relative && (
        <span className={cn("text-xs", overdue ? "text-destructive font-semibold" : "text-muted-foreground")}>
          {relative}
        </span>
      )}
    </span>
  );
}
