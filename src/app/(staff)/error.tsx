"use client";

import { Button } from "@/components/ui/button";

export default function StaffError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="grid max-w-lg gap-3">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="text-muted-foreground">
        The action couldn&apos;t be completed. It may not be allowed for your role, or the record may have changed.
      </p>
      <Button onClick={reset} className="justify-self-start">
        Try again
      </Button>
    </div>
  );
}
