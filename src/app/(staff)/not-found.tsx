import Link from "next/link";

export default function StaffNotFound() {
  return (
    <div className="grid max-w-lg gap-3">
      <h1 className="text-xl font-semibold">Not found</h1>
      <p className="text-muted-foreground">That record doesn&apos;t exist or you don&apos;t have access to it.</p>
      <Link href="/clients" className="underline underline-offset-4">
        Back to clients
      </Link>
    </div>
  );
}
