import type { Metadata } from "next";
import { AuthCard } from "@/components/auth-card";
import { LoginForm } from "@/features/auth/components/login-form";

export const metadata: Metadata = { title: "Client portal sign in" };

export default function PortalLoginPage() {
  return (
    <AuthCard title="Client portal" description="Sign in to share documents, message your accountant and pay invoices.">
      <LoginForm area="portal" />
    </AuthCard>
  );
}
