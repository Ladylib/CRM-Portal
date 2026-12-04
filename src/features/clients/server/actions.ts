"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseInput, toErrorState, withValues, type ActionState } from "@/server/action";
import { getAuthContext } from "@/server/authz/context";
import { NotFoundError } from "@/server/errors";
import { ContactSchema, ClientInputSchema, IdSchema, TaxIdLookupSchema } from "../schemas";
import * as service from "./service";

// Tax IDs are never echoed back to the browser.
const OMIT = ["taxId"] as const;

export async function createClientAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(ClientInputSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData, OMIT);
  let id: string;
  try {
    ({ id } = await service.createClient(await getAuthContext(), parsed.data));
  } catch (err) {
    return withValues(toErrorState(err), formData, OMIT);
  }
  revalidatePath("/clients");
  redirect(`/clients/${id}`);
}

export async function updateClientAction(
  clientId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = IdSchema.parse(clientId);
  const parsed = parseInput(ClientInputSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData, OMIT);
  try {
    await service.updateClient(await getAuthContext(), id, parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData, OMIT);
  }
  revalidatePath(`/clients/${id}`);
  redirect(`/clients/${id}`);
}

export async function updateContactAction(
  clientId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const id = IdSchema.parse(clientId);
  const parsed = parseInput(ContactSchema, formData);
  if (!parsed.ok) return withValues(parsed.state, formData);
  try {
    await service.updateClientContact(await getAuthContext(), id, parsed.data);
  } catch (err) {
    return withValues(toErrorState(err), formData);
  }
  revalidatePath(`/clients/${id}`);
  redirect(`/clients/${id}`);
}

export async function setArchivedAction(formData: FormData): Promise<void> {
  const id = IdSchema.parse(formData.get("clientId"));
  await service.setClientArchived(await getAuthContext(), id, formData.get("archived") === "true");
  revalidatePath(`/clients/${id}`);
  revalidatePath("/clients");
}

export async function revealTaxIdAction(clientId: string): Promise<ActionState<{ taxId: string }>> {
  try {
    const taxId = await service.revealTaxId(await getAuthContext(), IdSchema.parse(clientId));
    return { status: "success", data: { taxId } };
  } catch (err) {
    return toErrorState(err);
  }
}

/** Tax-ID search is a POST so the value never appears in a URL, history or server logs. */
export async function findByTaxIdAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseInput(TaxIdLookupSchema, formData);
  if (!parsed.ok) return parsed.state;
  let id: string;
  try {
    id = await service.findClientIdByTaxId(await getAuthContext(), parsed.data.taxId);
  } catch (err) {
    if (err instanceof NotFoundError) return { status: "error", message: "No client has that tax ID." };
    return toErrorState(err);
  }
  redirect(`/clients/${id}`);
}
