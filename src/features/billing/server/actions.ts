"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import {
  BillingSettingsSchema,
  CheckoutOutcomeSchema,
  draftFromFormData,
  RecordPaymentSchema,
  UpdateDraftSchema,
} from "../schemas";
import * as payments from "./payments";
import * as service from "./service";

const Id = z.cuid();

function revalidateBilling(invoiceId?: string, engagementId?: string | null) {
  revalidatePath("/billing", "layout");
  if (invoiceId) revalidatePath(`/portal/invoices/${invoiceId}`);
  revalidatePath("/portal/invoices");
  revalidatePath("/portal");
  if (engagementId) revalidatePath(`/jobs/${engagementId}`);
}

export async function updateBillingSettingsAction(
  engagementId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(engagementId);
  const parsed = parseInput(BillingSettingsSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await service.updateBillingSettings(await getAuthContext(), id, parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidatePath(`/jobs/${id}`);
  return { status: "success", data: undefined, message: "Billing settings saved." };
}

export async function createInvoiceAction(formData: FormData) {
  const engagementId = Id.parse(formData.get("engagementId"));
  const { id } = await service.createInvoiceForJob(await getAuthContext(), engagementId);
  revalidateBilling(id, engagementId);
  redirect(`/billing/invoices/${id}`);
}

export async function updateDraftAction(
  invoiceId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(invoiceId);
  const parsed = parseInput(UpdateDraftSchema, draftFromFormData(formData));
  if (!parsed.ok) {
    // Line errors arrive as "lines" issues; surface one readable message.
    return {
      status: "error",
      message: "Check the invoice lines: each needs a description, a quantity above 0 and an amount like 250.00.",
      fieldErrors: parsed.state.status === "error" ? parsed.state.fieldErrors : undefined,
    };
  }
  try {
    await service.updateDraft(await getAuthContext(), id, parsed.data);
  } catch (err) {
    return toErrorState(err);
  }
  revalidateBilling(id);
  return { status: "success", data: undefined, message: "Draft saved." };
}

export async function sendInvoiceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const id = Id.parse(formData.get("invoiceId"));
  let number: string;
  try {
    ({ number } = await service.sendInvoice(await getAuthContext(), id));
  } catch (err) {
    return toErrorState(err);
  }
  revalidateBilling(id);
  return { status: "success", data: undefined, message: `Sent as ${number}.` };
}

export async function voidInvoiceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const id = Id.parse(formData.get("invoiceId"));
  try {
    await service.voidInvoice(await getAuthContext(), id);
  } catch (err) {
    return toErrorState(err);
  }
  revalidateBilling(id);
  return { status: "success", data: undefined, message: "Invoice voided." };
}

export async function deleteDraftAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const id = Id.parse(formData.get("invoiceId"));
  let engagementId: string | null;
  try {
    ({ engagementId } = await service.deleteDraft(await getAuthContext(), id));
  } catch (err) {
    return toErrorState(err);
  }
  revalidateBilling(undefined, engagementId);
  redirect(engagementId ? `/jobs/${engagementId}` : "/billing");
}

export async function recordPaymentAction(
  invoiceId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(invoiceId);
  const parsed = parseInput(RecordPaymentSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  let paid: boolean;
  try {
    ({ paid } = await service.recordManualPayment(await getAuthContext(), id, parsed.data));
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidateBilling(id);
  return {
    status: "success",
    data: undefined,
    message: paid ? "Payment recorded. Invoice paid in full." : "Payment recorded.",
  };
}

/** Portal: start paying an invoice; redirects to the provider's checkout page. */
export async function payInvoiceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const id = Id.parse(formData.get("invoiceId"));
  let url: string;
  try {
    ({ url } = await payments.startCheckout(await getAuthContext(), id));
  } catch (err) {
    return toErrorState(err);
  }
  redirect(url);
}

/** Portal stub checkout page: pay or cancel. */
export async function completeStubCheckoutAction(
  paymentId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = Id.parse(paymentId);
  const parsed = parseInput(CheckoutOutcomeSchema, formData);
  if (!parsed.ok) return parsed.state;
  let invoiceId: string;
  try {
    ({ invoiceId } = await payments.completeStubCheckout(await getAuthContext(), id, parsed.data.outcome));
  } catch (err) {
    return toErrorState(err);
  }
  revalidateBilling(invoiceId);
  redirect(`/portal/invoices/${invoiceId}?payment=${parsed.data.outcome === "SUCCEEDED" ? "success" : "cancelled"}`);
}
