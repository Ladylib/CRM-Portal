"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import { RequestSignatureSchema, SignSchema } from "../schemas";
import * as service from "./service";

const Id = z.cuid();

function revalidateJob(engagementId: string) {
  revalidatePath(`/jobs/${engagementId}`);
  revalidatePath(`/portal/jobs/${engagementId}`, "layout");
  revalidatePath("/portal");
}

export async function requestSignatureAction(
  engagementId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(engagementId);
  const parsed = parseInput(RequestSignatureSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await service.requestSignature(await getAuthContext(), id, parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidateJob(id);
  return { status: "success", data: undefined, message: "Sent for signature." };
}

export async function signAction(
  signatureRequestId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(signatureRequestId);
  const parsed = parseInput(SignSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  let engagementId: string;
  try {
    ({ engagementId } = await service.signEmbedded(await getAuthContext(), id, parsed.data));
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidateJob(engagementId);
  redirect(`/portal/jobs/${engagementId}`);
}

export async function voidSignatureAction(formData: FormData) {
  const id = Id.parse(formData.get("signatureRequestId"));
  const { engagementId } = await service.voidSignature(await getAuthContext(), id);
  revalidateJob(engagementId);
}
