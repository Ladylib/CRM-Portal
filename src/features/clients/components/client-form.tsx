"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { SelectField } from "@/components/select-field";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ActionState } from "@/server/action";
import { CLIENT_STATUSES, CLIENT_STATUS_LABEL, CLIENT_TYPES, CLIENT_TYPE_LABEL } from "../schemas";

type ClientType = (typeof CLIENT_TYPES)[number];

export type ClientFormValues = {
  type: ClientType;
  status: string;
  displayName: string | null;
  firstName: string | null;
  lastName: string | null;
  dateOfBirth: string | null; // yyyy-mm-dd
  legalName: string | null;
  registrationNumber: string | null;
  jurisdictionId: string;
  fiscalYearEndMonth: number | null;
  fiscalYearEndDay: number | null;
  managerId: string | null;
  email: string | null;
  phone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
  taxIdLast4: string | null;
};

type Options = {
  jurisdictions: Array<{ id: string; name: string; taxIdLabel: string }>;
  managers: Array<{ id: string; name: string }>;
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function ClientForm({
  action,
  options,
  initial,
  cancelHref,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  options: Options;
  initial?: ClientFormValues;
  cancelHref: string;
}) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(action, { status: "idle" });
  const [type, setType] = useState<ClientType>(initial?.type ?? "INDIVIDUAL");
  const [jurisdictionId, setJurisdictionId] = useState(initial?.jurisdictionId ?? options.jurisdictions[0]?.id ?? "");
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  const isEdit = Boolean(initial);
  const taxLabel = options.jurisdictions.find((j) => j.id === jurisdictionId)?.taxIdLabel ?? "Tax ID";
  // After a failed submit, show what the user typed (React resets the form after an action).
  const submitted = state.status === "error" ? state.values : undefined;
  const v = (k: keyof ClientFormValues) => submitted?.[k] ?? String(initial?.[k] ?? "");

  return (
    <form action={formAction} className="grid max-w-3xl gap-8" noValidate>
      <FormMessage state={state} />

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-lg font-semibold">Client</legend>
        {isEdit ? (
          <div className="grid gap-1.5">
            <span className="text-sm font-medium">Type</span>
            <span>{CLIENT_TYPE_LABEL[type]}</span>
            <input type="hidden" name="type" value={type} />
          </div>
        ) : (
          <SelectField
            label="Type"
            name="type"
            value={type}
            onChange={(e) => setType(e.target.value as ClientType)}
            options={CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABEL[t] }))}
            errors={fe?.type}
          />
        )}
        <SelectField
          label="Status"
          name="status"
          defaultValue={submitted?.status ?? initial?.status ?? "ACTIVE"}
          options={CLIENT_STATUSES.map((s) => ({ value: s, label: CLIENT_STATUS_LABEL[s] }))}
        />

        {type === "INDIVIDUAL" ? (
          <>
            <FormField
              label="First name"
              name="firstName"
              defaultValue={v("firstName")}
              autoComplete="off"
              required
              errors={fe?.firstName}
            />
            <FormField
              label="Last name"
              name="lastName"
              defaultValue={v("lastName")}
              autoComplete="off"
              required
              errors={fe?.lastName}
            />
            <FormField
              label="Date of birth"
              name="dateOfBirth"
              type="date"
              defaultValue={v("dateOfBirth")}
              errors={fe?.dateOfBirth}
            />
          </>
        ) : (
          <>
            <FormField
              label="Legal name"
              name="legalName"
              defaultValue={v("legalName")}
              required
              errors={fe?.legalName}
            />
            <FormField
              label={type === "COMPANY" ? "Company number" : "Registration number"}
              name="registrationNumber"
              defaultValue={v("registrationNumber")}
              errors={fe?.registrationNumber}
            />
          </>
        )}
        <FormField
          label="Display name"
          name="displayName"
          defaultValue={v("displayName")}
          hint="Optional. Defaults to the person's name or legal name."
          errors={fe?.displayName}
        />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-lg font-semibold">Tax</legend>
        <SelectField
          label="Jurisdiction"
          name="jurisdictionId"
          value={jurisdictionId}
          onChange={(e) => setJurisdictionId(e.target.value)}
          options={options.jurisdictions.map((j) => ({ value: j.id, label: j.name }))}
          errors={fe?.jurisdictionId}
        />
        <FormField
          label={taxLabel}
          name="taxId"
          autoComplete="off"
          spellCheck={false}
          hint={
            isEdit && initial?.taxIdLast4
              ? `Currently ending ${initial.taxIdLast4}. Leave blank to keep it.`
              : "Stored encrypted."
          }
          errors={fe?.taxId}
        />
        <SelectField
          label="Fiscal year end – month"
          name="fiscalYearEndMonth"
          defaultValue={v("fiscalYearEndMonth")}
          placeholder={type === "COMPANY" ? "Choose a month" : "Use the jurisdiction's tax year"}
          options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))}
          errors={fe?.fiscalYearEndMonth}
        />
        <FormField
          label="Fiscal year end – day"
          name="fiscalYearEndDay"
          type="number"
          inputMode="numeric"
          min={1}
          max={31}
          defaultValue={v("fiscalYearEndDay")}
          errors={fe?.fiscalYearEndDay}
        />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-lg font-semibold">Contact</legend>
        <FormField
          label="Email"
          name="email"
          type="email"
          defaultValue={v("email")}
          autoComplete="off"
          errors={fe?.email}
        />
        <FormField
          label="Phone"
          name="phone"
          type="tel"
          defaultValue={v("phone")}
          autoComplete="off"
          errors={fe?.phone}
        />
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
        <FormField
          label="Country code"
          name="country"
          defaultValue={v("country")}
          maxLength={2}
          hint="Two letters, e.g. GB."
          errors={fe?.country}
        />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-lg font-semibold">Firm</legend>
        <SelectField
          label="Client manager"
          name="managerId"
          defaultValue={v("managerId")}
          placeholder="Unassigned"
          options={options.managers.map((m) => ({ value: m.id, label: m.name }))}
          errors={fe?.managerId}
        />
      </fieldset>

      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : isEdit ? "Save changes" : "Create client"}
        </Button>
        <Link href={cancelHref} className={buttonVariants({ variant: "outline" })}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
