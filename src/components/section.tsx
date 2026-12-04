import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** A titled card that is also a labelled landmark region (screen-reader navigable). */
export function Section({
  title,
  id,
  children,
  action,
}: {
  title: ReactNode;
  id: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Card aria-labelledby={id} role="region">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="contents">
          <CardTitle>{title}</CardTitle>
        </h2>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
