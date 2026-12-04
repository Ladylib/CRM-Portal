"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import { AddDeadlineSchema, ExtensionSchema, SetDeadlineStatusSchema } from "../schemas";
import * as service from "./service";

const Id = z.cuid();

function revalidate(engagementId: string) {
  revalidatePath(`/jobs/${engagementId}`);
  revalidatePath("/deadlines");
  revalidatePath("/dashboard");
  revalidatePath("/jobs");
}

export async function addDeadlineAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(AddDeadlineSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await service.addManualDeadline(await getAuthContext(), parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidate(parsed.data.engagementId);
  return { status: "success", data: undefined, message: "Deadline added." };
}

export async function setDeadlineStatusAction(engagementId: string, formData: FormData): Promise<void> {
  const parsed = SetDeadlineStatusSchema.parse(Object.fromEntries(formData));
  await service.setDeadlineStatus(await getAuthContext(), parsed.deadlineId, parsed.status);
  revalidate(Id.parse(engagementId));
}

export async function saveExtensionAction(
  target: { engagementId: string; deadlineId: string; extensionId?: string },
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const engagementId = Id.parse(target.engagementId);
  const deadlineId = Id.parse(target.deadlineId);
  const extensionId = target.extensionId ? Id.parse(target.extensionId) : undefined;
  const parsed = parseInput(ExtensionSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await service.saveExtension(await getAuthContext(), { deadlineId, extensionId }, parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidate(engagementId);
  return { status: "success", data: undefined, message: "Extension saved." };
}
