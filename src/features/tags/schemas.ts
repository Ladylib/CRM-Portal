import { z } from "zod";

export const TAG_COLORS = ["slate", "blue", "green", "amber", "red", "purple"] as const;

export const AddTagSchema = z.object({
  clientId: z.cuid(),
  name: z
    .string()
    .trim()
    .min(1, { error: "Enter a tag name." })
    .max(40, { error: "Use at most 40 characters." })
    .regex(/^[\p{L}\p{N} &'()./+-]+$/u, { error: "Use letters, numbers and simple punctuation." }),
});

export const RemoveTagSchema = z.object({ clientId: z.cuid(), tagId: z.cuid() });
