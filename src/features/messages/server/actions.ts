"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import { NewThreadSchema, ReplySchema } from "../schemas";
import * as service from "./service";

const Id = z.cuid();

/** Thread URLs on each side of the app. */
function threadPath(kind: "staff" | "client", engagementId: string, threadId: string) {
  return kind === "client"
    ? `/portal/jobs/${engagementId}/messages/${threadId}`
    : `/jobs/${engagementId}/messages/${threadId}`;
}

function revalidateMessages(engagementId: string) {
  revalidatePath(`/jobs/${engagementId}`, "layout");
  revalidatePath(`/portal/jobs/${engagementId}`, "layout");
  revalidatePath("/messages");
  revalidatePath("/portal", "layout");
}

export async function startThreadAction(
  engagementId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(engagementId);
  const parsed = parseInput(NewThreadSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  let path: string;
  try {
    const ctx = await getAuthContext();
    const thread = await service.startThread(ctx, id, parsed.data);
    path = threadPath(ctx.kind, id, thread.id);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidateMessages(id);
  redirect(path);
}

export async function replyAction(
  target: { engagementId: string; threadId: string },
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const engagementId = Id.parse(target.engagementId);
  const threadId = Id.parse(target.threadId);
  const parsed = parseInput(ReplySchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await service.reply(await getAuthContext(), threadId, parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidateMessages(engagementId);
  return { status: "success", data: undefined, message: "Message sent." };
}
