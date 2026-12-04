import "server-only";
import { todayIn } from "@/lib/dates";
import { env } from "./env";

/** Today's date in the firm's timezone (UTC-midnight Date, comparable with `@db.Date` columns). */
export function firmToday(now: Date = new Date()): Date {
  return todayIn(env().FIRM_TIMEZONE, now);
}
