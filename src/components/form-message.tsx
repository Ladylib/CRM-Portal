import { Alert, AlertDescription } from "@/components/ui/alert";

/** Announces form-level success/error messages to screen readers. */
export function FormMessage({ state }: { state: { status: string; message?: string } }) {
  if (state.status !== "error" && !(state.status === "success" && state.message)) return null;
  const isError = state.status === "error";
  return (
    <Alert variant={isError ? "destructive" : "default"} role={isError ? "alert" : "status"}>
      <AlertDescription>{state.message}</AlertDescription>
    </Alert>
  );
}
