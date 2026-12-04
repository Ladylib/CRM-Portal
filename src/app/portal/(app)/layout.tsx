import Link from "next/link";
import { SignOutButton } from "@/components/sign-out-button";
import { requireClientPage } from "@/server/authz/context";

export default async function PortalLayout({ children }: LayoutProps<"/portal">) {
  const ctx = await requireClientPage();
  return (
    <div className="flex min-h-screen flex-col bg-muted/30">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 p-4">
          <Link href="/portal" className="font-semibold">
            Client portal
          </Link>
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
