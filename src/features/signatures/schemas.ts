import { z } from "zod";

export const RequestSignatureSchema = z.object({
  documentId: z.cuid({ error: "Choose a document." }),
  signerUserId: z.cuid({ error: "Choose a signer." }),
});
export type RequestSignatureInput = z.output<typeof RequestSignatureSchema>;

export const SignSchema = z
  .object({
    decision: z.enum(["SIGNED", "DECLINED"]),
    typedName: z.string().trim().min(1, { error: "Type your full name." }).max(120),
    agree: z.literal("on", { error: "Confirm that you agree to sign electronically." }).optional(),
  })
  .refine((v) => v.decision === "DECLINED" || v.agree === "on", {
    error: "Confirm that you agree to sign electronically.",
    path: ["agree"],
  });
export type SignInput = z.output<typeof SignSchema>;
