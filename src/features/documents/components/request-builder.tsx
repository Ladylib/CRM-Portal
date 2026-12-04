"use client";

import { useActionState, useId, useRef, useState } from "react";
import { FormField } from "@/components/form-field";
import { FormMessage } from "@/components/form-message";
import { selectClass } from "@/components/select-field";
import { TextareaField } from "@/components/textarea-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/server/action";
import { createRequestAction } from "../server/actions";

type Category = { id: string; code: string; name: string };
type Row = { key: number; label: string; categoryId: string; required: boolean };

/** Common asks per category, to fill the checklist quickly. */
const SUGGESTIONS: { label: string; code: string }[] = [
  { label: "P60 from each employer", code: "EMPLOYMENT" },
  { label: "P11D (benefits in kind)", code: "EMPLOYMENT" },
  { label: "Bank interest statements", code: "BANK" },
  { label: "Dividend vouchers", code: "DIVIDENDS" },
  { label: "Rental income and expenses", code: "PROPERTY" },
  { label: "Pension contribution statements", code: "PENSION" },
];

export function RequestBuilder({ engagementId, categories }: { engagementId: string; categories: Category[] }) {
  const id = useId();
  const nextKey = useRef(1);
  const [rows, setRows] = useState<Row[]>([{ key: 0, label: "", categoryId: "", required: true }]);
  const [announcement, setAnnouncement] = useState("");
  const [state, action, pending] = useActionState<ActionState, FormData>(
    async (prev, fd) => {
      const r = await createRequestAction(engagementId, prev, fd);
      if (r.status === "success") setRows([{ key: nextKey.current++, label: "", categoryId: "", required: true }]);
      return r;
    },
    { status: "idle" },
  );
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const values = state.status === "error" ? state.values : undefined;

  const update = (key: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = (row: Partial<Row> = {}) => {
    setRows((rs) => [...rs, { key: nextKey.current++, label: "", categoryId: "", required: true, ...row }]);
    setAnnouncement(`Item ${rows.length + 1} added.`);
  };
  const remove = (key: number, n: number) => {
    setRows((rs) => rs.filter((r) => r.key !== key));
    setAnnouncement(`Item ${n} removed.`);
  };
  const unused = SUGGESTIONS.filter((s) => !rows.some((r) => r.label === s.label));

  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormMessage state={state} />
      <FormField
        label="Title"
        name="title"
        required
        maxLength={120}
        defaultValue={values?.title ?? "Documents for your tax return"}
        errors={errors?.title}
      />
      <TextareaField
        label="Message to the client (optional)"
        name="message"
        rows={2}
        maxLength={2000}
        defaultValue={values?.message}
        errors={errors?.message}
      />
      <FormField
        label="Due by (optional)"
        name="dueDate"
        type="date"
        defaultValue={values?.dueDate}
        errors={errors?.dueDate}
        className="w-44"
      />

      <div className="grid gap-3">
        {rows.map((row, i) => (
          <fieldset key={row.key} className="grid gap-2 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Item {i + 1}</legend>
            <div className="grid gap-2 sm:grid-cols-[1fr_14rem]">
              <div className="grid gap-1.5">
                <Label htmlFor={`${id}-label-${row.key}`}>Document</Label>
                <input
                  id={`${id}-label-${row.key}`}
                  name="itemLabel"
                  value={row.label}
                  onChange={(e) => update(row.key, { label: e.target.value })}
                  maxLength={200}
                  required
                  className={selectClass}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${id}-cat-${row.key}`}>Category</Label>
                <select
                  id={`${id}-cat-${row.key}`}
                  name="itemCategory"
                  value={row.categoryId}
                  onChange={(e) => update(row.key, { categoryId: e.target.value })}
                  required
                  className={selectClass}
                >
                  <option value="" disabled>
                    Choose…
                  </option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <input type="hidden" name="itemDescription" value="" />
            <input type="hidden" name="itemRequired" value={row.required ? "1" : "0"} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <input
                  id={`${id}-req-${row.key}`}
                  type="checkbox"
                  checked={row.required}
                  onChange={(e) => update(row.key, { required: e.target.checked })}
                  className="size-4"
                />
                <Label htmlFor={`${id}-req-${row.key}`}>Required</Label>
              </div>
              {rows.length > 1 && (
                <Button type="button" size="sm" variant="ghost" onClick={() => remove(row.key, i + 1)}>
                  Remove item {i + 1}
                </Button>
              )}
            </div>
          </fieldset>
        ))}
        {errors?.items && <p className="text-destructive text-sm font-medium">{errors.items.join(" ")}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => add()}>
            Add item
          </Button>
          {unused.length > 0 && (
            <span className="text-muted-foreground flex flex-wrap items-center gap-1 text-sm">
              Quick add:
              {unused.map((s) => (
                <Button
                  key={s.label}
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const categoryId = categories.find((c) => c.code === s.code)?.id ?? "";
                    const blank = rows.find((r) => !r.label && !r.categoryId);
                    if (blank) {
                      update(blank.key, { label: s.label, categoryId });
                      setAnnouncement(`${s.label} added.`);
                    } else add({ label: s.label, categoryId });
                  }}
                >
                  {s.label}
                </Button>
              ))}
            </span>
          )}
        </div>
        <p role="status" className="sr-only">
          {announcement}
        </p>
      </div>

      <Button type="submit" disabled={pending} className="justify-self-start">
        {pending ? "Sending…" : "Send request"}
      </Button>
    </form>
  );
}
