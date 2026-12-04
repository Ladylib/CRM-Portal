"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { loginAction, type LoginState } from "../server/actions";

export function LoginForm({ area }: { area: "staff" | "portal" }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, { status: "idle" });
  const needsCode = state.status === "mfa_required";
  // Controlled so React doesn't reset them after the action: the code step resubmits them.
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const otpRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (needsCode) otpRef.current?.focus();
  }, [needsCode]);

  const fieldErrors = state.status === "error" ? state.fieldErrors : undefined;
  const forgotHref = area === "portal" ? "/portal/forgot-password" : "/forgot-password";

  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      {/* Inputs stay mounted (hidden) during the code step so the browser resubmits them. */}
      <div className={needsCode ? "hidden" : "grid gap-4"}>
        <FormField
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          errors={fieldErrors?.email}
        />
        <FormField
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          errors={fieldErrors?.password}
        />
      </div>
      {needsCode && (
        <FormField
          ref={otpRef}
          label="Authentication code"
          name="otp"
          inputMode="numeric"
          autoComplete="one-time-code"
          hint="Enter the 6-digit code from your authenticator app, or a recovery code."
          required
        />
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Signing in…" : needsCode ? "Verify" : "Sign in"}
      </Button>
      <Link href={forgotHref} className="text-center text-sm underline underline-offset-4">
        Forgot your password?
      </Link>
    </form>
  );
}
