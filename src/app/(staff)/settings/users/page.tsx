import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InviteUserForm } from "@/features/auth/components/invite-user-form";
import { setUserActiveAction } from "@/features/auth/server/actions";
import { listStaffUsers } from "@/features/auth/server/service";
import { can, requireStaffPage } from "@/server/authz/context";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage() {
  const ctx = await requireStaffPage();
  if (!can(ctx, "users:manage")) notFound();
  const users = await listStaffUsers(ctx);

  return (
    <div className="grid gap-8">
      <section aria-labelledby="users-heading" className="grid gap-4">
        <h1 id="users-heading" className="text-2xl font-semibold">
          Staff users
        </h1>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Name</TableHead>
              <TableHead scope="col">Email</TableHead>
              <TableHead scope="col">Role</TableHead>
              <TableHead scope="col">Status</TableHead>
              <TableHead scope="col">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((u) => (
              <TableRow key={u.id}>
                <TableCell>{u.name}</TableCell>
                <TableCell>{u.email}</TableCell>
                <TableCell className="capitalize">{u.role.toLowerCase()}</TableCell>
                <TableCell className="flex gap-2">
                  <Badge variant={u.isActive ? "default" : "secondary"}>{u.isActive ? "Active" : "Deactivated"}</Badge>
                  {!u.mfaEnabledAt && <Badge variant="outline">MFA pending</Badge>}
                </TableCell>
                <TableCell className="text-right">
                  {u.id !== ctx.userId && (u.role !== "PARTNER" || ctx.role === "PARTNER") && (
                    <form action={setUserActiveAction}>
                      <input type="hidden" name="userId" value={u.id} />
                      <input type="hidden" name="active" value={String(!u.isActive)} />
                      <Button
                        type="submit"
                        variant="outline"
                        size="sm"
                        aria-label={`${u.isActive ? "Deactivate" : "Reactivate"} ${u.name}`}
                      >
                        {u.isActive ? "Deactivate" : "Reactivate"}
                      </Button>
                    </form>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      <section aria-labelledby="invite-heading" className="grid gap-4">
        <h2 id="invite-heading" className="text-lg font-semibold">
          Invite a staff member
        </h2>
        <InviteUserForm canInvitePartner={ctx.role === "PARTNER"} />
      </section>
    </div>
  );
}
