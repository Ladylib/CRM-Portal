import { z } from "zod";

const body = z
  .string()
  .trim()
  .min(1, { error: "Write a note first." })
  .max(10_000, { error: "Notes can be at most 10,000 characters." });

export const AddNoteSchema = z.object({ clientId: z.cuid(), body });
export const UpdateNoteSchema = z.object({ noteId: z.cuid(), body });
export const NoteIdSchema = z.object({ noteId: z.cuid() });
