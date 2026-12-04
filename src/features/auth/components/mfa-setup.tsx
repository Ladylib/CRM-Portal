"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ActionState } from "@/server/action";
import { beginMfaAction, confirmMfaAction, type MfaSetupData } from "../server/actions";

export function MfaSetup() {
  const [setup, setSetup] = useState<ActionState<MfaSetupData>>({ status: "idle" });
  const [loading, startLoading] = useTransition();
  const [state, confirm, pending] = useActionState<ActionState<{ recoveryCodes: string[] }>, FormData>(
    confirmMfaAction,
    {
      status: "idle",
    },
  );

  // Each call generates a new secret, so guard against React StrictMode's double effect run.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    startLoading(async () => setSetup(await beginMfaAction()));
  }, []);

  if (state.status === "success") {
    return (
      <div className="grid gap-4">
        <p role="status">Two-factor authentication is on. Save these recovery codes somewhere safe; each works once.</p>
        <ul className="grid grid-cols-2 gap-2 rounded-md border p-3 font-mono text-sm" aria-label="Recovery codes">
          {state.data.recoveryCodes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <Link href="/dashboard" className={buttonVariants()}>
          I&apos;ve saved my codes — continue
        </Link>
      </div>
    );
  }

  if (loading || setup.status === "idle") return <p role="status">Preparing setup…</p>;
  if (setup.status === "error") return <FormMessage state={setup} />;

  return (
    <div className="grid gap-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>Open an authenticator app (e.g. Microsoft Authenticator, 1Password, Google Authenticator).</li>
        <li>Scan the QR code, or enter the setup key manually.</li>
        <li>Enter the 6-digit code it shows.</li>
      </ol>
      {/* eslint-disable-next-line @next/next/no-img-element -- data URL generated server-side */}
      <img
        src={setup.data.qrDataUrl}
        alt="QR code for your authenticator app"
        width={180}
        height={180}
        className="mx-auto"
      />
      <div>
        <p className="text-muted-foreground text-sm" id="setup-key-label">
          Setup key
        </p>
        <code aria-labelledby="setup-key-label" className="bg-muted block rounded p-2 text-sm break-all">
          {setup.data.secret}
        </code>
      </div>
      <form action={confirm} className="grid gap-4" noValidate>
        <FormMessage state={state} />
        <FormField
          label="6-digit code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          errors={state.status === "error" ? state.fieldErrors?.code : undefined}
        />
        <Button type="submit" disabled={pending}>
          {pending ? "Verifying…" : "Turn on two-factor authentication"}
        </Button>
      </form>
    </div>
  );
}
