import { useId, type ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";

export const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive";

type Props = ComponentProps<"select"> & {
  label: string;
  name: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  /** Adds an empty first option with this text. */
  placeholder?: string;
  errors?: string[];
  hint?: string;
};

/** Labelled native <select> (fully keyboard and screen-reader accessible). */
export function SelectField({ label, name, options, placeholder, errors, hint, id, className, ...rest }: Props) {
  const autoId = useId();
  const selectId = id ?? `${name}-${autoId}`;
  const hintId = hint ? `${selectId}-hint` : undefined;
  const errorId = errors?.length ? `${selectId}-error` : undefined;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={selectId}>{label}</Label>
      <select
        id={selectId}
        name={name}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
        className={cn(selectClass, className)}
        {...rest}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {errorId && (
        <p id={errorId} className="text-sm font-medium text-destructive">
          {errors!.join(" ")}
        </p>
      )}
    </div>
  );
}
