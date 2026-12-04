"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/server/action";
import { findByTaxIdAction } from "../server/actions";

/** Exact tax-ID lookup. Submitted as a POST so the value never lands in the URL. */
export function TaxIdLookup() {
  const [state, action, pending] = useActionState<ActionState, FormData>(findByTaxIdAction, { status: "idle" });
  return (
    <form action={action} className="grid gap-1.5" noValidate>
      <Label htmlFor="taxid-lookup">Find by tax ID</Label>
      <div className="flex gap-2">
        <Input
          id="taxid-lookup"
          name="taxId"
          autoComplete="off"
          spellCheck={false}
          className="w-44"
          aria-describedby="taxid-lookup-msg"
        />
        <Button type="submit" variant="outline" disabled={pending}>
          Find
        </Button>
      </div>
      <p
        id="taxid-lookup-msg"
        role={state.status === "error" ? "alert" : undefined}
        className="text-destructive min-h-5 text-sm"
      >
        {state.status === "error" ? (state.fieldErrors?.taxId?.[0] ?? state.message) : ""}
      </p>
    </form>
  );
}
