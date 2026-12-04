import type { Metadata } from "next";
import { getAuthContext } from "@/server/authz/context";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const ctx = await getAuthContext();
  return (
    <div className="grid gap-2">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <p className="text-muted-foreground">Welcome, {ctx.name}. Clients, jobs and deadlines arrive in later phases.</p>
    </div>
  );
}
