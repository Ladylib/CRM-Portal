import { redirect } from "next/navigation";
import { auth } from "@/auth";

/** Entry point after sign-in: send each role to its home area. */
export default async function Home() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect(session.user.role === "CLIENT" ? "/portal" : "/dashboard");
}
