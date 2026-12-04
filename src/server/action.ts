import "server-only";
import { z } from "zod";
import { AppError, ValidationError } from "./errors";
import { logger } from "./logger";

export type ActionState<T = undefined> =
  | { status: "idle" }
  | { status: "success"; data: T; message?: string }
  | {
      status: "error";
      message: string;
      fieldErrors?: Record<string, string[]>;
      /** Submitted values to redisplay (React resets forms after an action). Never sensitive fields. */
      values?: Record<string, string>;
    };

/** Plain-text form values for redisplay, minus anything sensitive. */
export function formValues(formData: FormData, omit: readonly string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of formData) {
    if (typeof v === "string" && !omit.includes(k) && !k.startsWith("$ACTION")) out[k] = v;
  }
  return out;
}

/** Attach redisplay values to an error state. */
export function withValues<T>(state: ActionState<T>, formData: FormData, omit: readonly string[] = []): ActionState<T> {
  return state.status === "error" ? { ...state, values: formValues(formData, omit) } : state;
}

export const idle = { status: "idle" } as const;

/** Parse FormData/object input with Zod, returning a uniform error state instead of throwing. */
export function parseInput<S extends z.ZodType>(
  schema: S,
  input: unknown,
): { ok: true; data: z.infer<S> } | { ok: false; state: ActionState<never> } {
  const raw = input instanceof FormData ? Object.fromEntries(input) : input;
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, data: parsed.data };
  const flat = z.flattenError(parsed.error);
  return {
    ok: false,
    state: { status: "error", message: "Please fix the highlighted fields.", fieldErrors: flat.fieldErrors as Record<string, string[]> },
  };
}

/** Convert thrown errors into action state. Unexpected errors are logged and masked. */
export function toErrorState(err: unknown): ActionState<never> {
  if (err instanceof ValidationError) return { status: "error", message: err.message, fieldErrors: err.fieldErrors };
  if (err instanceof AppError) return { status: "error", message: err.message };
  logger.error({ err: err instanceof Error ? { name: err.name, message: err.message } : "unknown" }, "action failed");
  return { status: "error", message: "Something went wrong. Please try again." };
}
