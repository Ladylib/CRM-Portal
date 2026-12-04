import type { Metadata } from "next";
import { AuthCard } from "@/components/auth-card";
import { SetPasswordForm } from "@/features/auth/components/set-password-form";

export const metadata: Metadata = { title: "Reset password" };

export default function PortalResetPasswordPage() {
  return (
    <AuthCard title="Choose a new password">
      <SetPasswordForm mode="reset" loginHref="/portal/login" />
    </AuthCard>
  );
}
