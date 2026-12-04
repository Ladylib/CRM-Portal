"use client";

import { useActionState, useId, useRef, useState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { SelectField, selectClass } from "@/components/select-field";
import { TextareaField } from "@/components/textarea-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionState } from "@/server/action";
import { formatMoney, invoiceTotals, MAX_LINES, parseMoney, parseQuantity } from "../money";
import { LINE_KIND_LABEL, LINE_KINDS } from "../schemas";
import {
  completeStubCheckoutAction,
  deleteDraftAction,
  payInvoiceAction,
  recordPaymentAction,
  sendInvoiceAction,
  updateBillingSettingsAction,
  updateDraftAction,
  voidInvoiceAction,
} from "../server/actions";

const idle: ActionState = { status: "idle" };

type EditableLine = { key: string; kind: string; description: string; quantity: string; unitPrice: string };

/** Draft editor: add/remove lines, live totals (the server recomputes them authoritatively). */
export function DraftEditor({
  invoiceId,
  currency,
  taxRateBps,
  taxLabel,
  initialLines,
  initialNotes,
}: {
  invoiceId: string;
  currency: string;
  taxRateBps: number;
  taxLabel: string;
  initialLines: Omit<EditableLine, "key">[];
  initialNotes: string;
}) {
  const formId = useId();
  const [state, action, pending] = useActionState(updateDraftAction.bind(null, invoiceId), idle);
  // Keys must match between server and client render (they feed element IDs), so they are
  // positional for the initial lines and counted per component instance after that.
  const nextKey = useRef(initialLines.length);
  const newKey = () => `l${nextKey.current++}`;
  const [lines, setLines] = useState<EditableLine[]>(() => initialLines.map((l, i) => ({ ...l, key: `l${i}` })));
  const [notes, setNotes] = useState(initialNotes);

  const update = (key: string, patch: Partial<EditableLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const parsed = lines.map((l) => ({
    quantityHundredths: parseQuantity(l.quantity) ?? 0,
    unitPriceCents: parseMoney(l.unitPrice) ?? 0,
  }));
  const totals = invoiceTotals(parsed, taxRateBps);
  const money = (c: number) => formatMoney(c, currency);

  return (
    <form action={action} className="grid gap-4" noValidate aria-labelledby={`${formId}-title`}>
      <h3 id={`${formId}-title`} className="sr-only">
        Edit draft
      </h3>
      <FormMessage state={state} />
      {lines.length === 0 && <p className="text-muted-foreground text-sm">No lines yet. Add one below.</p>}
      <ol className="grid gap-3">
        {lines.map((l, i) => {
          const n = i + 1;
          const id = `${formId}-${l.key}`;
          const amount = totals.amounts[i] ?? 0;
          return (
            <li
              key={l.key}
              className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[8rem_1fr_6rem_8rem_auto] sm:items-end"
            >
              <div className="grid gap-1">
                <label htmlFor={`${id}-kind`} className="text-xs font-medium">
                  Line {n} type
                </label>
                <select
                  id={`${id}-kind`}
                  name="kind"
                  className={selectClass}
                  value={l.kind}
                  onChange={(e) => update(l.key, { kind: e.target.value })}
                >
                  {LINE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {LINE_KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1">
                <label htmlFor={`${id}-desc`} className="text-xs font-medium">
                  Line {n} description
                </label>
                <Input
                  id={`${id}-desc`}
                  name="description"
                  value={l.description}
                  maxLength={200}
                  onChange={(e) => update(l.key, { description: e.target.value })}
                />
              </div>
              <div className="grid gap-1">
                <label htmlFor={`${id}-qty`} className="text-xs font-medium">
                  {l.kind === "HOURLY" ? `Line ${n} hours` : `Line ${n} quantity`}
                </label>
                <Input
                  id={`${id}-qty`}
                  name="quantity"
                  inputMode="decimal"
                  value={l.quantity}
                  onChange={(e) => update(l.key, { quantity: e.target.value })}
                />
              </div>
              <div className="grid gap-1">
                <label htmlFor={`${id}-price`} className="text-xs font-medium">
                  {l.kind === "HOURLY" ? `Line ${n} rate` : `Line ${n} unit price`}
                </label>
                <Input
                  id={`${id}-price`}
                  name="unitPrice"
                  inputMode="decimal"
                  value={l.unitPrice}
                  onChange={(e) => update(l.key, { unitPrice: e.target.value })}
                />
              </div>
              <div className="flex items-center justify-between gap-2 sm:justify-end">
                <span className="text-sm tabular-nums" aria-label={`Line ${n} amount`}>
                  {money(amount)}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                  aria-label={`Remove line ${n}`}
                >
                  Remove
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={lines.length >= MAX_LINES}
          onClick={() =>
            setLines((ls) => [...ls, { key: newKey(), kind: "FIXED", description: "", quantity: "1", unitPrice: "" }])
          }
        >
          Add line
        </Button>
      </div>
      <dl className="grid justify-end gap-1 text-sm" aria-live="polite">
        <div className="flex justify-between gap-8">
          <dt>Subtotal</dt>
          <dd className="tabular-nums">{money(totals.subtotalCents)}</dd>
        </div>
        <div className="flex justify-between gap-8">
          <dt>
            {taxLabel} ({taxRateBps / 100}%)
          </dt>
          <dd className="tabular-nums">{money(totals.taxCents)}</dd>
        </div>
        <div className="flex justify-between gap-8 font-semibold">
          <dt>Total</dt>
          <dd className="tabular-nums">{money(totals.totalCents)}</dd>
        </div>
      </dl>
      <TextareaField
        label="Notes shown on the invoice (optional)"
        name="notes"
        value={notes}
        maxLength={1000}
        rows={3}
        onChange={(e) => setNotes(e.target.value)}
      />
      <Button type="submit" disabled={pending} className="justify-self-start">
        {pending ? "Saving…" : "Save draft"}
      </Button>
    </form>
  );
}

function SingleActionForm({
  invoiceId,
  action: serverAction,
  label,
  pendingLabel,
  confirm,
  variant = "default",
}: {
  invoiceId: string;
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  label: string;
  pendingLabel: string;
  confirm?: string;
  variant?: "default" | "outline" | "destructive";
}) {
  const [state, action, pending] = useActionState(serverAction, idle);
  return (
    <form
      action={action}
      className="grid gap-2"
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <FormMessage state={state} />
      <Button type="submit" variant={variant} disabled={pending} className="justify-self-start">
        {pending ? pendingLabel : label}
      </Button>
    </form>
  );
}

export function SendInvoiceForm({ invoiceId, totalText }: { invoiceId: string; totalText: string }) {
  return (
    <SingleActionForm
      invoiceId={invoiceId}
      action={sendInvoiceAction}
      label="Send to client"
      pendingLabel="Sending…"
      confirm={`Send this invoice for ${totalText}? It gets a number, can no longer be edited, and the client is emailed.`}
    />
  );
}

export function VoidInvoiceForm({ invoiceId }: { invoiceId: string }) {
  return (
    <SingleActionForm
      invoiceId={invoiceId}
      action={voidInvoiceAction}
      label="Void invoice"
      pendingLabel="Voiding…"
      variant="destructive"
      confirm="Void this invoice? It's withdrawn from the client portal and can't be reopened."
    />
  );
}

export function DeleteDraftForm({ invoiceId }: { invoiceId: string }) {
  return (
    <SingleActionForm
      invoiceId={invoiceId}
      action={deleteDraftAction}
      label="Delete draft"
      pendingLabel="Deleting…"
      variant="outline"
      confirm="Delete this draft invoice?"
    />
  );
}

export function RecordPaymentForm({
  invoiceId,
  outstanding,
  today,
}: {
  invoiceId: string;
  outstanding: string;
  today: string;
}) {
  const [state, action, pending] = useActionState(recordPaymentAction.bind(null, invoiceId), idle);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="grid gap-3" noValidate>
      <FormMessage state={state} />
      <FormField
        label="Amount received"
        name="amount"
        inputMode="decimal"
        defaultValue={values?.amount ?? outstanding}
        errors={errors?.amount}
        required
      />
      <FormField
        label="Date received"
        name="paidOn"
        type="date"
        defaultValue={values?.paidOn ?? today}
        max={today}
        errors={errors?.paidOn}
        required
      />
      <FormField
        label="Reference (optional)"
        name="reference"
        hint="For your records, e.g. the bank transfer reference."
        defaultValue={values?.reference}
        errors={errors?.reference}
        maxLength={100}
      />
      <Button type="submit" disabled={pending} className="justify-self-start">
        {pending ? "Recording…" : "Record payment"}
      </Button>
    </form>
  );
}

export function BillingSettingsForm({
  engagementId,
  billingType,
  fixedFee,
  hourlyRate,
}: {
  engagementId: string;
  billingType: "FIXED" | "HOURLY";
  fixedFee: string;
  hourlyRate: string;
}) {
  const [state, action, pending] = useActionState(updateBillingSettingsAction.bind(null, engagementId), idle);
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;
  const [type, setType] = useState(values?.billingType ?? billingType);
  return (
    <form action={action} className="grid gap-3" noValidate>
      <FormMessage state={state} />
      <SelectField
        label="Billing"
        name="billingType"
        options={[
          { value: "FIXED", label: "Fixed fee" },
          { value: "HOURLY", label: "Hourly" },
        ]}
        value={type}
        onChange={(e) => setType(e.target.value as "FIXED" | "HOURLY")}
        errors={errors?.billingType}
      />
      {type === "FIXED" ? (
        <FormField
          key="fee"
          label="Fixed fee (excl. tax)"
          name="fixedFee"
          inputMode="decimal"
          defaultValue={values?.fixedFee ?? fixedFee}
          errors={errors?.fixedFee}
          required
        />
      ) : (
        <FormField
          key="rate"
          label="Hourly rate (excl. tax)"
          name="hourlyRate"
          inputMode="decimal"
          defaultValue={values?.hourlyRate ?? hourlyRate}
          errors={errors?.hourlyRate}
          required
        />
      )}
      <Button type="submit" variant="outline" disabled={pending} className="justify-self-start">
        {pending ? "Saving…" : "Save billing"}
      </Button>
    </form>
  );
}

/** Portal: start paying the balance (goes to the provider's hosted checkout). */
export function PayInvoiceForm({ invoiceId, amountText }: { invoiceId: string; amountText: string }) {
  const [state, action, pending] = useActionState(payInvoiceAction, idle);
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <FormMessage state={state} />
      <Button type="submit" disabled={pending} className="justify-self-start">
        {pending ? "Opening checkout…" : `Pay ${amountText}`}
      </Button>
    </form>
  );
}

/** The stub provider's "hosted" checkout: no card details, just succeed or cancel. */
export function StubCheckoutForm({ paymentId, amountText }: { paymentId: string; amountText: string }) {
  const [state, action, pending] = useActionState(completeStubCheckoutAction.bind(null, paymentId), idle);
  return (
    <form action={action} className="grid gap-3">
      <FormMessage state={state} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="outcome" value="SUCCEEDED" disabled={pending}>
          {pending ? "Processing…" : `Confirm test payment of ${amountText}`}
        </Button>
        <Button type="submit" name="outcome" value="FAILED" variant="outline" disabled={pending}>
          Cancel payment
        </Button>
      </div>
    </form>
  );
}
