"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ActionState } from "@/server/action";

type Contact = Record<
  "email" | "phone" | "addressLine1" | "addressLine2" | "city" | "region" | "postalCode" | "country",
  string | null
>;

/** Contact-details-only editor (used by Admins). */
export function ContactForm({
  action,
  initial,
  cancelHref,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  initial: Contact;
  cancelHref: string;
}) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(action, { status: "idle" });
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  const submitted = state.status === "error" ? state.values : undefined;
  const v = (k: keyof Contact) => submitted?.[k] ?? initial[k] ?? "";
  return (
    <form action={formAction} className="grid max-w-3xl gap-6" noValidate>
      <FormMessage state={state} />
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-lg font-semibold">Contact details</legend>
        <FormField label="Email" name="email" type="email" defaultValue={v("email")} errors={fe?.email} />
        <FormField label="Phone" name="phone" type="tel" defaultValue={v("phone")} errors={fe?.phone} />
        <FormField
          label="Address line 1"
          name="addressLine1"
          defaultValue={v("addressLine1")}
          errors={fe?.addressLine1}
        />
        <FormField
          label="Address line 2"
          name="addressLine2"
          defaultValue={v("addressLine2")}
          errors={fe?.addressLine2}
        />
        <FormField label="Town / city" name="city" defaultValue={v("city")} errors={fe?.city} />
        <FormField label="County / region" name="region" defaultValue={v("region")} errors={fe?.region} />
        <FormField label="Postcode" name="postalCode" defaultValue={v("postalCode")} errors={fe?.postalCode} />
        <FormField label="Country code" name="country" maxLength={2} defaultValue={v("country")} errors={fe?.country} />
      </fieldset>
      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save contact details"}
        </Button>
        <Link href={cancelHref} className={buttonVariants({ variant: "outline" })}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
