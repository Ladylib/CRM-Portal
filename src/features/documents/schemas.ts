import { z } from "zod";
import { isoDate } from "@/features/engagements/schemas";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "./file-types";

const optionalCuid = z
  .union([z.literal(""), z.cuid()])
  .optional()
  .transform((v) => (v ? v : undefined));

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `Use at most ${max} characters.` })
    .optional()
    .transform((v) => (v ? v : undefined));

const checkbox = z
  .union([z.literal("on"), z.literal("1"), z.literal("true"), z.boolean()])
  .optional()
  .transform((v) => v === true || v === "on" || v === "1" || v === "true");

export const UploadFileSchema = z
  .file({ error: "Choose a file to upload." })
  .min(1, { error: "The file is empty." })
  .max(MAX_UPLOAD_BYTES, { error: `Files can be at most ${MAX_UPLOAD_LABEL}.` });

/** Where an upload goes. A request item implies its job, client and category. */
export const UploadTargetSchema = z.object({
  requestItemId: optionalCuid,
  engagementId: optionalCuid,
  clientId: optionalCuid,
  categoryId: optionalCuid,
  /** Staff uploads only; client uploads are always visible to the client. */
  visibleToClient: checkbox,
});
export type UploadTarget = z.output<typeof UploadTargetSchema>;

// ───────────────────────── Document requests ─────────────────────────

export const REVIEW_STATUSES = ["PENDING", "ACCEPTED", "REJECTED", "NOT_APPLICABLE"] as const;

export const ITEM_STATUS_LABEL = {
  PENDING: "Waiting for upload",
  SUBMITTED: "Uploaded, awaiting review",
  ACCEPTED: "Accepted",
  REJECTED: "Needs another upload",
  NOT_APPLICABLE: "Not needed",
} as const;

export const REQUEST_STATUS_LABEL = { OPEN: "Open", COMPLETE: "Complete", CANCELLED: "Cancelled" } as const;

export const RequestItemSchema = z.object({
  label: z.string().trim().min(1, { error: "Describe the document." }).max(200),
  description: text(500),
  categoryId: z.cuid({ error: "Choose a category." }),
  required: z.boolean().default(true),
});

export const CreateRequestSchema = z.object({
  title: z.string().trim().min(1, { error: "Enter a title." }).max(120),
  message: text(2000),
  dueDate: z
    .union([z.literal(""), isoDate()])
    .optional()
    .transform((v) => (v ? v : undefined)),
  items: z
    .array(RequestItemSchema)
    .min(1, { error: "Add at least one document." })
    .max(50, { error: "Use at most 50 items." }),
});
export type CreateRequestInput = z.output<typeof CreateRequestSchema>;

export const ReviewItemSchema = z
  .object({
    itemId: z.cuid(),
    status: z.enum(REVIEW_STATUSES),
    reviewNote: text(500),
  })
  .refine((v) => v.status !== "REJECTED" || !!v.reviewNote, {
    error: "Tell the client what's wrong so they can upload a better copy.",
    path: ["reviewNote"],
  });
export type ReviewItemInput = z.output<typeof ReviewItemSchema>;
