import { headers } from "next/headers";

export type RequestMeta = { ip?: string; userAgent?: string };

/** Client IP and user agent for audit entries. Safe to call outside a request (returns {}). */
export async function getRequestMeta(): Promise<RequestMeta> {
  try {
    const h = await headers();
    const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || undefined;
    const userAgent = h.get("user-agent")?.slice(0, 255) || undefined;
    return { ip, userAgent };
  } catch {
    return {};
  }
}
