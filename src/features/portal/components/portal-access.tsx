"use client";

import { useActionState, useState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionState } from "@/server/action";
import { invitePortalUserAction, revokePortalAccessAction } from "../server/actions";

type Person = { id: string; name: string; email: string; isActive: boolean; invitePending: boolean };

export function PortalAccess({
  clientId,
  people,
  canInvite,
}: {
  clientId: string;
  people: Person[];
  canInvite: boolean;
}) {
  const [round, setRound] = useState(0);
  const [state, action, pending] = useActionState<ActionState, FormData>(
    async (prev, fd) => {
      const r = await invitePortalUserAction(clientId, prev, fd);
      if (r.status === "success") setRound((n) => n + 1);
      return r;
    },
    { status: "idle" },
  );
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;

  return (
    <div className="grid gap-4">
      {people.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nobody can see this client in the portal yet.</p>
      ) : (
        <ul className="grid gap-2">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="grid">
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground break-all">{p.email}</span>
              </span>
              <span className="flex items-center gap-2">
                {p.invitePending && <Badge variant="outline">Invited</Badge>}
                {!p.isActive && <Badge variant="destructive">Deactivated</Badge>}
                <form action={revokePortalAccessAction.bind(null, clientId)}>
                  <input type="hidden" name="userId" value={p.id} />
                  <Button type="submit" size="sm" variant="ghost" aria-label={`Remove portal access for ${p.name}`}>
                    Remove
                  </Button>
                </form>
              </span>
            </li>
          ))}
        </ul>
      )}
      {canInvite && (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">Invite someone</summary>
          <form key={round} action={action} className="mt-3 grid gap-3" noValidate>
            <FormMessage state={state} />
            <FormField
              label="Name"
              name="name"
              required
              maxLength={120}
              defaultValue={values?.name}
              errors={errors?.name}
            />
            <FormField
              label="Email"
              name="email"
              type="email"
              required
              autoComplete="off"
              defaultValue={values?.email}
              errors={errors?.email}
            />
            <Button type="submit" size="sm" disabled={pending} className="justify-self-start">
              {pending ? "Sending…" : "Send invitation"}
            </Button>
          </form>
        </details>
      )}
      {state.status === "success" && round > 0 && (
        <p role="status" className="text-sm">
          {state.message}
        </p>
      )}
    </div>
  );
}
