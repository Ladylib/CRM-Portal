import type { Metadata } from "next";
import { AuthCard } from "@/components/auth-card";
import { SetPasswordForm } from "@/features/auth/components/set-password-form";

export const metadata: Metadata = { title: "Accept invitation" };

export default function InvitePage() {
  return (
    <AuthCard title="Set up your account" description="Choose a password. You'll set up two-factor authentication next.">
      <SetPasswordForm mode="invite" loginHref="/login" />
    </AuthCard>
  );
}
