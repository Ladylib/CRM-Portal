"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import { ChangeStatusSchema, CreateEngagementSchema, UpdateEngagementSchema } from "../schemas";
import * as service from "./service";

const Id = z.cuid();

function revalidateJob(id: string) {
  revalidatePath(`/jobs/${id}`);
  revalidatePath("/jobs");
  revalidatePath("/deadlines");
  revalidatePath("/dashboard");
}

export async function createEngagementAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(CreateEngagementSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  let id: string;
  try {
    ({ id } = await service.createEngagement(await getAuthContext(), parsed.data));
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidateJob(id);
  revalidatePath(`/clients/${parsed.data.clientId}`);
  redirect(`/jobs/${id}`);
}

export async function updateEngagementAction(
  engagementId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(engagementId);
  const parsed = parseInput(UpdateEngagementSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await service.updateEngagement(await getAuthContext(), id, parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidateJob(id);
  redirect(`/jobs/${id}`);
}

/** Used by the job page's status form and by the board (called directly with an object). */
export async function changeStatusAction(
  _prev: ActionState,
  input: FormData | Record<string, unknown>,
): Promise<ActionState> {
  const parsed = parseInput(ChangeStatusSchema, input);
  if (!parsed.ok) return parsed.state;
  try {
    await service.changeEngagementStatus(await getAuthContext(), parsed.data);
  } catch (err) {
    return toErrorState(err);
  }
  revalidateJob(parsed.data.engagementId);
  return { status: "success", data: undefined };
}
