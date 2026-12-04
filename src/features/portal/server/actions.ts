"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import { PortalInviteSchema } from "../schemas";
import * as users from "./users";

const Id = z.cuid();

export async function invitePortalUserAction(
  clientId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(clientId);
  const parsed = parseInput(PortalInviteSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  let invited: boolean;
  try {
    ({ invited } = await users.invitePortalUser(await getAuthContext(), id, parsed.data));
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidatePath(`/clients/${id}`);
  return {
    status: "success",
    data: undefined,
    message: invited ? `Invitation sent to ${parsed.data.email}.` : `${parsed.data.name} can now see this client.`,
  };
}

export async function revokePortalAccessAction(clientId: string, formData: FormData) {
  const id = Id.parse(clientId);
  const userId = Id.parse(formData.get("userId"));
  await users.revokePortalAccess(await getAuthContext(), id, userId);
  revalidatePath(`/clients/${id}`);
}
