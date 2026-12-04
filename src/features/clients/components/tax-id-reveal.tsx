"use client";

import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { revealTaxIdAction } from "../server/actions";

const HIDE_AFTER_MS = 30_000;

/** Shows ••••1234; "Reveal" fetches the full value (audited) and re-masks it after 30 seconds. */
export function TaxIdReveal({ clientId, last4, canReveal }: { clientId: string; last4: string; canReveal: boolean }) {
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!value) return;
    const t = setTimeout(() => setValue(null), HIDE_AFTER_MS);
    return () => clearTimeout(t);
  }, [value]);

  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono" aria-live="polite">
        {value ?? <span aria-label={`ending ${last4}`}>••••••{last4}</span>}
      </span>
      {canReveal && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() =>
            value
              ? setValue(null)
              : start(async () => {
                  const r = await revealTaxIdAction(clientId);
                  if (r.status === "success") {
                    setValue(r.data.taxId);
                    setError(null);
                  } else if (r.status === "error") setError(r.message);
                })
          }
        >
          {value ? "Hide" : "Reveal"}
        </Button>
      )}
      {error && (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      )}
    </span>
  );
}
