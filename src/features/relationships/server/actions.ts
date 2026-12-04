"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import { AddRelationshipSchema } from "../schemas";
import * as service from "./service";

export async function addRelationshipAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(AddRelationshipSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await service.addRelationship(await getAuthContext(), parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidatePath(`/clients/${parsed.data.fromClientId}`);
  revalidatePath(`/clients/${parsed.data.toClientId}`);
  return { status: "success", data: undefined, message: "Relationship added." };
}

const RemoveSchema = z.object({ relationshipId: z.cuid(), clientId: z.cuid() });

export async function removeRelationshipAction(formData: FormData): Promise<void> {
  const { relationshipId, clientId } = RemoveSchema.parse(Object.fromEntries(formData));
  await service.removeRelationship(await getAuthContext(), relationshipId);
  revalidatePath(`/clients/${clientId}`);
}
