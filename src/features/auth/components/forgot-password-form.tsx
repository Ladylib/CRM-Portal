"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/server/action";
import { requestPasswordResetAction } from "../server/actions";

export function ForgotPasswordForm({ loginHref }: { loginHref: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(requestPasswordResetAction, {
    status: "idle",
  });
  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <FormField
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        errors={state.status === "error" ? state.fieldErrors?.email : undefined}
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Sending…" : "Send reset link"}
      </Button>
      <Link href={loginHref} className="text-center text-sm underline underline-offset-4">
        Back to sign in
      </Link>
    </form>
  );
}
