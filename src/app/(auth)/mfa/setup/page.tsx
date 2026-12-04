import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth-card";
import { MfaSetup } from "@/features/auth/components/mfa-setup";
import { getSessionUser } from "@/server/authz/context";

export const metadata: Metadata = { title: "Set up two-factor authentication" };

export default async function MfaSetupPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role === "CLIENT") redirect("/portal");
  return (
    <AuthCard title="Set up two-factor authentication" description="Staff accounts must use an authenticator app.">
      <MfaSetup />
    </AuthCard>
  );
}
