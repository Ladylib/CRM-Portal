"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import { CreateRequestSchema, ReviewItemSchema, UploadFileSchema, UploadTargetSchema } from "../schemas";
import * as requests from "./requests";
import * as documents from "./service";

const Id = z.cuid();

/** Job pages on both sides show documents, requests and the client's document list. */
function revalidateJob(engagementId: string | null | undefined) {
  if (engagementId) {
    revalidatePath(`/jobs/${engagementId}`);
    revalidatePath(`/portal/jobs/${engagementId}`);
  }
  revalidatePath("/portal");
  revalidatePath("/portal/documents");
  revalidatePath("/clients/[id]", "page");
}

export async function uploadDocumentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const target = parseInput(UploadTargetSchema, formData);
  if (!target.ok) return target.state;
  const file = UploadFileSchema.safeParse(formData.get("file"));
  if (!file.success) {
    const message = file.error.issues[0]?.message ?? "Choose a file to upload.";
    return { status: "error", message, fieldErrors: { file: [message] } };
  }
  try {
    const ctx = await getAuthContext();
    const result = await documents.uploadDocument(ctx, target.data, file.data);
    revalidateJob(result.engagementId);
    if (ctx.kind === "client" && result.engagementId && result.scanStatus !== "INFECTED") {
      await requests.notifyTeamOfUpload(result.engagementId);
    }
    return {
      status: "success",
      data: undefined,
      message:
        result.scanStatus === "INFECTED"
          ? "The file failed a virus check and was removed. Please upload a clean copy."
          : `Uploaded ${file.data.name}.`,
    };
  } catch (err) {
    return toErrorState(err);
  }
}

/** The request builder posts items as parallel fields: itemLabel / itemCategory / itemRequired (one per row). */
function requestFromFormData(formData: FormData) {
  const labels = formData.getAll("itemLabel").map(String);
  const descriptions = formData.getAll("itemDescription").map(String);
  const categories = formData.getAll("itemCategory").map(String);
  const required = formData.getAll("itemRequired").map(String);
  return {
    title: formData.get("title"),
    message: formData.get("message") ?? undefined,
    dueDate: formData.get("dueDate") ?? undefined,
    items: labels.map((label, i) => ({
      label,
      description: descriptions[i] || undefined,
      categoryId: categories[i] ?? "",
      required: required[i] !== "0",
    })),
  };
}

export async function createRequestAction(
  engagementId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(engagementId);
  const parsed = parseInput(CreateRequestSchema, requestFromFormData(formData));
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await requests.createDocumentRequest(await getAuthContext(), id, parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidateJob(id);
  return { status: "success", data: undefined, message: "Request sent to the client." };
}

export async function reviewItemAction(
  engagementId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(engagementId);
  const parsed = parseInput(ReviewItemSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await requests.reviewRequestItem(await getAuthContext(), parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidateJob(id);
  return { status: "success", data: undefined, message: "Saved." };
}

export async function cancelRequestAction(engagementId: string, formData: FormData) {
  const id = Id.parse(engagementId);
  const requestId = Id.parse(formData.get("requestId"));
  await requests.cancelDocumentRequest(await getAuthContext(), requestId);
  revalidateJob(id);
}

export async function setVisibilityAction(engagementId: string | null, formData: FormData) {
  const documentId = Id.parse(formData.get("documentId"));
  const visible = formData.get("visible") === "1";
  await documents.setDocumentVisibility(await getAuthContext(), documentId, visible);
  revalidateJob(engagementId ? Id.parse(engagementId) : null);
}

export async function deleteDocumentAction(formData: FormData) {
  const documentId = Id.parse(formData.get("documentId"));
  const doc = await documents.deleteDocument(await getAuthContext(), documentId);
  revalidateJob(doc.engagementId);
}
