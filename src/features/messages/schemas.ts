import { z } from "zod";

export const MESSAGE_MAX = 5000;

const body = z
  .string()
  .trim()
  .min(1, { error: "Write a message." })
  .max(MESSAGE_MAX, { error: `Use at most ${MESSAGE_MAX} characters.` });

export const NewThreadSchema = z.object({
  subject: z.string().trim().min(1, { error: "Enter a subject." }).max(150, { error: "Use at most 150 characters." }),
  body,
});
export type NewThreadInput = z.output<typeof NewThreadSchema>;

export const ReplySchema = z.object({ body });
export type ReplyInput = z.output<typeof ReplySchema>;
