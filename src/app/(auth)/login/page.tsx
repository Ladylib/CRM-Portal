import type { Metadata } from "next";
import { AuthCard } from "@/components/auth-card";
import { LoginForm } from "@/features/auth/components/login-form";

export const metadata: Metadata = { title: "Staff sign in" };

export default function StaffLoginPage() {
  return (
    <AuthCard title="Staff sign in" description="Sign in to manage clients, returns and billing.">
      <LoginForm area="staff" />
    </AuthCard>
  );
}
