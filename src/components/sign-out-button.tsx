import { logoutAction } from "@/features/auth/server/actions";
import { Button } from "@/components/ui/button";

export function SignOutButton({ area }: { area: "staff" | "portal" }) {
  return (
    <form action={logoutAction}>
      <input type="hidden" name="area" value={area} />
      <Button type="submit" variant="outline" size="sm">
        Sign out
      </Button>
    </form>
  );
}
