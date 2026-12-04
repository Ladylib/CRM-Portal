"use server";

import QRCode from "qrcode";
import { AuthError, CredentialsSignin } from "next-auth";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { signIn, signOut, unstable_update } from "@/auth";
import { getAuthContext, getSessionUser } from "@/server/authz/context";
import { assertStaff } from "@/server/authz/guards";
import { parseInput, toErrorState, type ActionState } from "@/server/action";
import { UnauthenticatedError } from "@/server/errors";
import {
  InviteUserSchema,
  LoginSchema,
  MfaCodeSchema,
  RequestResetSchema,
  SetPasswordSchema,
  SetUserActiveSchema,
} from "../schemas";
import * as service from "./service";

const LOGIN_MESSAGES: Record<string, string> = {
  invalid: "Email or password is incorrect.",
  locked: `Too many failed attempts. Try again in ${service.LOCKOUT_MINUTES} minutes or reset your password.`,
  mfa_invalid: "That code is incorrect or has already been used.",
};

export type LoginState = ActionState | { status: "mfa_required" };

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = parseInput(LoginSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    await signIn("credentials", { ...parsed.data, otp: parsed.data.otp ?? "", redirect: false });
  } catch (err) {
    if (err instanceof CredentialsSignin) {
      if (err.code === "mfa_required") return { status: "mfa_required" };
      return { status: "error", message: LOGIN_MESSAGES[err.code] ?? LOGIN_MESSAGES.invalid };
    }
    if (err instanceof AuthError) return { status: "error", message: LOGIN_MESSAGES.invalid };
    throw err;
  }
  // Redirect straight to the role's home (outside try: redirect() throws by design).
  redirect(await service.postLoginPath(parsed.data.email));
}

export async function logoutAction(formData: FormData) {
  const portal = formData.get("area") === "portal";
  await signOut({ redirectTo: portal ? "/portal/login" : "/login" });
}

export async function requestPasswordResetAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(RequestResetSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    await service.requestPasswordReset(parsed.data.email);
  } catch (err) {
    toErrorState(err); // log, but always respond identically (no account enumeration)
  }
  return { status: "success", data: undefined, message: "If that email has an account, we've sent a reset link." };
}

export async function resetPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(SetPasswordSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    await service.resetPassword(parsed.data.token, parsed.data.password);
    return { status: "success", data: undefined, message: "Password updated. You can now sign in." };
  } catch (err) {
    return toErrorState(err);
  }
}

export async function acceptInviteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(SetPasswordSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    await service.acceptInvite(parsed.data.token, parsed.data.password);
    return { status: "success", data: undefined, message: "Your account is ready. You can now sign in." };
  } catch (err) {
    return toErrorState(err);
  }
}

export type MfaSetupData = { secret: string; qrDataUrl: string };

export async function beginMfaAction(): Promise<ActionState<MfaSetupData>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new UnauthenticatedError();
    const { secret, uri } = await service.beginMfaEnrolment(user);
    return { status: "success", data: { secret, qrDataUrl: await QRCode.toDataURL(uri) } };
  } catch (err) {
    return toErrorState(err);
  }
}

export async function confirmMfaAction(
  _prev: ActionState<{ recoveryCodes: string[] }>,
  formData: FormData,
): Promise<ActionState<{ recoveryCodes: string[] }>> {
  const parsed = parseInput(MfaCodeSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    const user = await getSessionUser();
    if (!user) throw new UnauthenticatedError();
    const result = await service.confirmMfaEnrolment(user, parsed.data.code);
    await unstable_update({}); // jwt callback re-reads MFA status from the DB
    return { status: "success", data: result };
  } catch (err) {
    return toErrorState(err);
  }
}

export async function inviteUserAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(InviteUserSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    const ctx = await getAuthContext();
    assertStaff(ctx);
    await service.inviteStaffUser(ctx, parsed.data);
    revalidatePath("/settings/users");
    return { status: "success", data: undefined, message: `Invitation sent to ${parsed.data.email}.` };
  } catch (err) {
    return toErrorState(err);
  }
}

export async function setUserActiveAction(formData: FormData): Promise<void> {
  const parsed = parseInput(SetUserActiveSchema, {
    userId: formData.get("userId"),
    active: formData.get("active") === "true",
  });
  if (!parsed.ok) return;
  const ctx = await getAuthContext();
  assertStaff(ctx);
  await service.setUserActive(ctx, parsed.data.userId, parsed.data.active);
  revalidatePath("/settings/users");
}
