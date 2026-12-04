import { useId, type ComponentProps } from "react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Props = ComponentProps<typeof Textarea> & { label: string; name: string; errors?: string[]; srOnlyLabel?: boolean };

export function TextareaField({ label, name, errors, srOnlyLabel, id, ...rest }: Props) {
  const autoId = useId();
  const fieldId = id ?? `${name}-${autoId}`;
  const errorId = errors?.length ? `${fieldId}-error` : undefined;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={fieldId} className={srOnlyLabel ? "sr-only" : undefined}>
        {label}
      </Label>
      <Textarea id={fieldId} name={name} aria-invalid={errorId ? true : undefined} aria-describedby={errorId} {...rest} />
      {errorId && (
        <p id={errorId} className="text-sm font-medium text-destructive">
          {errors!.join(" ")}
        </p>
      )}
    </div>
  );
}
