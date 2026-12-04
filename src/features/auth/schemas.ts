import { z } from "zod";

export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Enter a valid email address." }).max(254));

export const PasswordSchema = z
  .string()
  .min(12, { error: "Use at least 12 characters." })
  .max(128, { error: "Use at most 128 characters." });

/** 6-digit authenticator code or a recovery code (XXXXX-XXXXX). */
export const OtpSchema = z
  .string()
  .trim()
  .max(20)
  .optional()
  .transform((v) => (v ? v : undefined));

export const LoginSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1, { error: "Enter your password." }).max(128),
  otp: OtpSchema,
});
export type LoginInput = { email: string; password: string; otp?: string };

export const TokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,64}$/, { error: "This link is invalid." });

export const SetPasswordSchema = z
  .object({
    token: TokenSchema,
    password: PasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    error: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export const RequestResetSchema = z.object({ email: EmailSchema });

export const MfaCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, { error: "Enter the 6-digit code from your app." }),
});

export const InviteUserSchema = z.object({
  email: EmailSchema,
  name: z.string().trim().min(1, { error: "Enter a name." }).max(120),
  role: z.enum(["PARTNER", "PREPARER", "ADMIN"]),
});

export const SetUserActiveSchema = z.object({
  userId: z.cuid(),
  active: z.boolean(),
});
