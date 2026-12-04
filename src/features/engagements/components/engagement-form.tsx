"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { SelectField } from "@/components/select-field";
import { Button, buttonVariants } from "@/components/ui/button";
import type { PeriodBasis } from "@/generated/prisma/enums";
import { defaultEngagementName, defaultPeriod } from "@/features/deadlines/engine";
import { formatDate } from "@/lib/dates";
import type { ActionState } from "@/server/action";
import { createEngagementAction, updateEngagementAction } from "../server/actions";

type Person = { id: string; name: string };

type CreateProps = {
  mode: "create";
  client: {
    id: string;
    displayName: string;
    managerId: string | null;
    fiscalYearEnd: { month: number; day: number } | null;
  };
  taxYearEnd: { month: number; day: number };
  formTypes: Array<{ id: string; code: string; name: string; periodBasis: PeriodBasis }>;
  assignees: Person[];
  defaultTaxYear: number;
};

type EditProps = {
  mode: "edit";
  engagementId: string;
  values: {
    name: string;
    periodStart: string;
    periodEnd: string;
    preparerId: string;
    reviewerId: string;
    partnerId: string;
  };
  assignees: Person[];
  locked: boolean;
};

export function EngagementForm(props: CreateProps | EditProps) {
  const action =
    props.mode === "create" ? createEngagementAction : updateEngagementAction.bind(null, props.engagementId);
  const [state, formAction, pending] = useActionState<ActionState, FormData>(action, { status: "idle" });
  const fe = state.status === "error" ? state.fieldErrors : undefined;
  const submitted = state.status === "error" ? state.values : undefined;
  const v = (k: string, fallback = "") => submitted?.[k] ?? fallback;
  const people = props.assignees.map((p) => ({ value: p.id, label: p.name }));
  const cancelHref = props.mode === "create" ? `/clients/${props.client.id}` : `/jobs/${props.engagementId}`;

  return (
    <form action={formAction} className="grid max-w-2xl gap-6" noValidate>
      <FormMessage state={state} />
      {props.mode === "create" ? (
        <CreateFields {...props} fe={fe} v={v} />
      ) : (
        <fieldset className="grid gap-4">
          <legend className="mb-2 text-lg font-semibold">Job</legend>
          <FormField
            label="Name"
            name="name"
            defaultValue={v("name", props.values.name)}
            required
            maxLength={120}
            errors={fe?.name}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label="Period start"
              name="periodStart"
              type="date"
              defaultValue={v("periodStart", props.values.periodStart)}
              readOnly={props.locked}
              errors={fe?.periodStart}
            />
            <FormField
              label="Period end"
              name="periodEnd"
              type="date"
              defaultValue={v("periodEnd", props.values.periodEnd)}
              readOnly={props.locked}
              hint={
                props.locked ? "Filed returns keep their period." : "Changing the period recalculates open deadlines."
              }
              errors={fe?.periodEnd}
            />
          </div>
        </fieldset>
      )}

      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 text-lg font-semibold">People</legend>
        <SelectField
          label="Preparer"
          name="preparerId"
          options={people}
          placeholder="Unassigned"
          defaultValue={v("preparerId", props.mode === "edit" ? props.values.preparerId : "")}
          errors={fe?.preparerId}
        />
        <SelectField
          label="Reviewer"
          name="reviewerId"
          options={people}
          placeholder="Unassigned"
          defaultValue={v("reviewerId", props.mode === "edit" ? props.values.reviewerId : "")}
          errors={fe?.reviewerId}
        />
        <SelectField
          label="Partner"
          name="partnerId"
          options={people}
          placeholder="Unassigned"
          defaultValue={v(
            "partnerId",
            props.mode === "edit"
              ? props.values.partnerId
              : (props.assignees.find((a) => a.id === props.client.managerId)?.id ?? ""),
          )}
          errors={fe?.partnerId}
        />
      </fieldset>

      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : props.mode === "create" ? "Create job" : "Save changes"}
        </Button>
        <Link href={cancelHref} className={buttonVariants({ variant: "outline" })}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

function CreateFields({
  client,
  taxYearEnd,
  formTypes,
  defaultTaxYear,
  fe,
  v,
}: CreateProps & { fe?: Record<string, string[]>; v: (k: string, fallback?: string) => string }) {
  const [formTypeId, setFormTypeId] = useState(v("formTypeId", formTypes.length === 1 ? formTypes[0]!.id : ""));
  const [taxYear, setTaxYear] = useState(v("taxYear", String(defaultTaxYear)));
  const form = formTypes.find((f) => f.id === formTypeId);
  const year = Number(taxYear);
  const period =
    form && Number.isInteger(year) && year >= 2000 && year <= 2100
      ? defaultPeriod({ basis: form.periodBasis, taxYear: year, taxYearEnd, fiscalYearEnd: client.fiscalYearEnd })
      : null;
  const periodHint = !form
    ? "Choose a form to see the default period."
    : period
      ? `Leave blank to use ${formatDate(period.periodStart)} – ${formatDate(period.periodEnd)}.`
      : "Required: this client has no year end recorded.";

  return (
    <fieldset className="grid gap-4">
      <legend className="mb-2 text-lg font-semibold">Job for {client.displayName}</legend>
      <input type="hidden" name="clientId" value={client.id} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Form"
          name="formTypeId"
          value={formTypeId}
          onChange={(e) => setFormTypeId(e.target.value)}
          options={formTypes.map((f) => ({ value: f.id, label: `${f.code} – ${f.name}` }))}
          placeholder="Choose a form"
          required
          errors={fe?.formTypeId}
        />
        <FormField
          label="Year"
          name="taxYear"
          type="number"
          inputMode="numeric"
          min={2000}
          max={2100}
          value={taxYear}
          onChange={(e) => setTaxYear(e.target.value)}
          hint="The calendar year the period ends in (UK 2025/26 = 2026)."
          required
          errors={fe?.taxYear}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Period start"
          name="periodStart"
          type="date"
          defaultValue={v("periodStart")}
          errors={fe?.periodStart}
        />
        <FormField
          label="Period end"
          name="periodEnd"
          type="date"
          defaultValue={v("periodEnd")}
          hint={periodHint}
          errors={fe?.periodEnd}
        />
      </div>
      <FormField
        label="Name (optional)"
        name="name"
        maxLength={120}
        defaultValue={v("name")}
        placeholder={
          form && period ? defaultEngagementName(form.code, period.periodStart, period.periodEnd) : undefined
        }
        hint="Defaults to the form and period, e.g. SA100 2025/26."
        errors={fe?.name}
      />
    </fieldset>
  );
}
