"use client";

import Link from "next/link";
import { useActionState, useSyncExternalStore } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ActionState } from "@/server/action";
import { acceptInviteAction, resetPasswordAction } from "../server/actions";

/** Reads the one-time token from the URL fragment (never sent to the server in the URL). */
function useFragmentToken(): string | null {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener("hashchange", cb);
      return () => window.removeEventListener("hashchange", cb);
    },
    () => new URLSearchParams(window.location.hash.slice(1)).get("token"),
    () => null,
  );
}

export function SetPasswordForm({ mode, loginHref }: { mode: "reset" | "invite"; loginHref: string }) {
  const token = useFragmentToken();
  const [state, action, pending] = useActionState<ActionState, FormData>(
    mode === "reset" ? resetPasswordAction : acceptInviteAction,
    { status: "idle" },
  );
  const fieldErrors = state.status === "error" ? state.fieldErrors : undefined;

  if (state.status === "success") {
    return (
      <div className="grid gap-4">
        <FormMessage state={state} />
        <Link href={loginHref} className={buttonVariants()}>
          Go to sign in
        </Link>
      </div>
    );
  }

  if (!token) {
    return (
      <Alert variant="destructive" role="alert">
        <AlertDescription>This link is invalid. Open the link from your email again.</AlertDescription>
      </Alert>
    );
  }

  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="token" value={token} />
      <FormField
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        hint="At least 12 characters."
        required
        errors={fieldErrors?.password}
      />
      <FormField
        label="Confirm password"
        name="confirmPassword"
        type="password"
        autoComplete="new-password"
        required
        errors={fieldErrors?.confirmPassword}
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : mode === "reset" ? "Reset password" : "Create account"}
      </Button>
    </form>
  );
}
