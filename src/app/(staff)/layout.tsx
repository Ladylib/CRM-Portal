import Link from "next/link";
import { SignOutButton } from "@/components/sign-out-button";
import { can, requireStaffPage } from "@/server/authz/context";

export default async function StaffLayout({ children }: LayoutProps<"/">) {
  const ctx = await requireStaffPage();
  const nav = [
    { href: "/dashboard", label: "Dashboard", show: true },
    { href: "/clients", label: "Clients", show: can(ctx, "client:read") },
    { href: "/jobs", label: "Jobs", show: can(ctx, "engagement:read") },
    { href: "/deadlines", label: "Deadlines", show: can(ctx, "engagement:read") },
    { href: "/messages", label: "Messages", show: can(ctx, "client:readSensitive") },
    { href: "/billing", label: "Billing", show: can(ctx, "billing:read") },
    { href: "/settings/users", label: "Users", show: can(ctx, "users:manage") },
  ].filter((i) => i.show);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 p-4">
          <Link href="/dashboard" className="font-semibold">
            CRM Portal
          </Link>
          <nav aria-label="Main">
            <ul className="flex gap-4 text-sm">
              {nav.map((i) => (
                <li key={i.href}>
                  <Link href={i.href} className="underline-offset-4 hover:underline">
                    {i.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="flex items-center gap-3 text-sm">
            <span>
              {ctx.name} <span className="text-muted-foreground">({ctx.role.toLowerCase()})</span>
            </span>
            <SignOutButton area="staff" />
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 p-4">
        {children}
      </main>
    </div>
  );
}
