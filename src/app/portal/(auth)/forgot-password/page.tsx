import type { Metadata } from "next";
import { AuthCard } from "@/components/auth-card";
import { ForgotPasswordForm } from "@/features/auth/components/forgot-password-form";

export const metadata: Metadata = { title: "Forgot password" };

export default function PortalForgotPasswordPage() {
  return (
    <AuthCard title="Forgot your password?" description="We'll email you a link to reset it.">
      <ForgotPasswordForm loginHref="/portal/login" />
    </AuthCard>
  );
}
