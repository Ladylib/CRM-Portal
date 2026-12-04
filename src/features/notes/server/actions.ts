"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import { AddNoteSchema, UpdateNoteSchema } from "../schemas";
import * as service from "./service";

export async function addNoteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(AddNoteSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await service.addNote(await getAuthContext(), parsed.data.clientId, parsed.data.body);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidatePath(`/clients/${parsed.data.clientId}`);
  return { status: "success", data: undefined, message: "Note added." };
}

export async function updateNoteAction(clientId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(UpdateNoteSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    await service.updateNote(await getAuthContext(), parsed.data.noteId, parsed.data.body);
  } catch (err) {
    return toErrorState(err);
  }
  revalidatePath(`/clients/${z.cuid().parse(clientId)}`);
  return { status: "success", data: undefined, message: "Note saved." };
}

const NoteActionSchema = z.object({ noteId: z.cuid(), clientId: z.cuid() });

export async function deleteNoteAction(formData: FormData): Promise<void> {
  const { noteId, clientId } = NoteActionSchema.parse(Object.fromEntries(formData));
  await service.deleteNote(await getAuthContext(), noteId);
  revalidatePath(`/clients/${clientId}`);
}

export async function toggleNotePinAction(formData: FormData): Promise<void> {
  const { noteId, clientId } = NoteActionSchema.parse(Object.fromEntries(formData));
  await service.toggleNotePin(await getAuthContext(), noteId);
  revalidatePath(`/clients/${clientId}`);
}
