import Link from "next/link";
import { SignOutButton } from "@/components/sign-out-button";
import { countUnreadThreads } from "@/features/messages/server/service";
import { requireClientPage } from "@/server/authz/context";

export default async function PortalLayout({ children }: LayoutProps<"/portal">) {
  const ctx = await requireClientPage();
  const unread = await countUnreadThreads(ctx);
  const nav = [
    { href: "/portal", label: "Home" },
    { href: "/portal/documents", label: "Documents" },
    { href: "/portal/invoices", label: "Invoices" },
    { href: "/portal/messages", label: unread ? `Messages (${unread} unread)` : "Messages" },
  ];
  return (
    <div className="bg-muted/30 flex min-h-screen flex-col">
      <header className="bg-background border-b">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 p-4">
          <Link href="/portal" className="font-semibold">
            Client portal
          </Link>
          <nav aria-label="Portal">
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
            <span>{ctx.name}</span>
            <SignOutButton area="portal" />
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-4xl flex-1 p-4">
        {children}
      </main>
    </div>
  );
}
