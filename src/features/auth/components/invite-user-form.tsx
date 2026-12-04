"use client";

import { useActionState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/server/action";
import { inviteUserAction } from "../server/actions";

export function InviteUserForm({ canInvitePartner }: { canInvitePartner: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(inviteUserAction, { status: "idle" });
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  return (
    <form action={action} className="grid max-w-md gap-4" noValidate>
      <FormMessage state={state} />
      <FormField label="Full name" name="name" autoComplete="off" required errors={fe?.name} />
      <FormField label="Email" name="email" type="email" autoComplete="off" required errors={fe?.email} />
      <div className="grid gap-1.5">
        <Label htmlFor="invite-role">Role</Label>
        <select
          id="invite-role"
          name="role"
          defaultValue="PREPARER"
          className="h-9 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="PREPARER">Preparer</option>
          <option value="ADMIN">Admin</option>
          {canInvitePartner && <option value="PARTNER">Partner</option>}
        </select>
      </div>
      <Button type="submit" disabled={pending} className="justify-self-start">
        {pending ? "Sending…" : "Send invitation"}
      </Button>
    </form>
  );
}
