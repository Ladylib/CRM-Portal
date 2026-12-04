import { NextResponse, type NextRequest } from "next/server";
import { applyEsignEvents } from "@/features/signatures/server/service";
import { esignProvider } from "@/integrations/esign";
import { logger } from "@/server/logger";

const MAX_BODY_BYTES = 1024 * 1024;

/**
 * E-signature provider webhook. Unauthenticated by session: authenticity comes from the
 * provider's signature over the raw body. Redeliveries are harmless (events are idempotent).
 */
export async function POST(request: NextRequest, { params }: RouteContext<"/api/webhooks/esign/[provider]">) {
  const provider = esignProvider();
  if ((await params).provider !== provider.name) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return NextResponse.json({ error: "Too large" }, { status: 413 });
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Too large" }, { status: 413 });

  const events = provider.parseWebhook(raw, request.headers);
  if (!events) {
    logger.warn({ provider: provider.name }, "rejected e-sign webhook (bad signature or body)");
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }
  const { applied } = await applyEsignEvents(provider.name, events);
  return NextResponse.json({ received: events.length, applied });
}
