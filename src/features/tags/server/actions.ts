"use server";

import { revalidatePath } from "next/cache";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import { AddTagSchema, RemoveTagSchema } from "../schemas";
import * as service from "./service";

export async function addTagAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(AddTagSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await service.addTagToClient(await getAuthContext(), parsed.data.clientId, parsed.data.name);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidatePath(`/clients/${parsed.data.clientId}`);
  return { status: "success", data: undefined };
}

export async function removeTagAction(formData: FormData): Promise<void> {
  const { clientId, tagId } = RemoveTagSchema.parse(Object.fromEntries(formData));
  await service.removeTagFromClient(await getAuthContext(), clientId, tagId);
  revalidatePath(`/clients/${clientId}`);
}
