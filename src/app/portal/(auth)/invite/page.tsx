import type { Metadata } from "next";
import { AuthCard } from "@/components/auth-card";
import { SetPasswordForm } from "@/features/auth/components/set-password-form";

export const metadata: Metadata = { title: "Accept invitation" };

export default function PortalInvitePage() {
  return (
    <AuthCard title="Set up your client portal" description="Choose a password to finish setting up your account.">
      <SetPasswordForm mode="invite" loginHref="/portal/login" />
    </AuthCard>
  );
}
