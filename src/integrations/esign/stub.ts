import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ESIGN_EVENT_TYPES, type EsignEvent, type EsignProvider, type SendEnvelopeInput } from "./types";

export const STUB_SIGNATURE_HEADER = "x-stub-signature";

const WebhookBody = z.object({
  events: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        envelopeId: z.string().min(1).max(200),
        event: z.enum(ESIGN_EVENT_TYPES),
        occurredAt: z.iso.datetime(),
      }),
    )
    .min(1)
    .max(100),
});

/**
 * Development stub. "Sends" envelopes without contacting anyone; the signer signs on the
 * portal's own page. Webhooks use the same shape a real provider would: a JSON body signed with
 * HMAC-SHA256 (`x-stub-signature: sha256=<hex>`), so the webhook route is exercised for real.
 */
export class StubEsignProvider implements EsignProvider {
  readonly name = "stub";
  readonly embeddedSigning = true;

  constructor(private readonly secret: () => string | undefined) {}

  async send(input: SendEnvelopeInput) {
    void input;
    return { providerRef: `stub_${randomUUID()}` };
  }

  async void(providerRef: string) {
    void providerRef;
  }

  async signingUrl() {
    return null; // embedded
  }

  /** Signs a body as the stub provider would. Exposed for tests and local tooling. */
  sign(rawBody: string): string {
    const secret = this.secret();
    if (!secret) throw new Error("ESIGN_WEBHOOK_SECRET is not set");
    return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  }

  /** Builds a signed webhook delivery for an event (tests and local tooling). */
  webhook(events: EsignEvent[]): { body: string; headers: Record<string, string> } {
    const body = JSON.stringify({
      events: events.map((e) => ({
        id: e.eventId,
        envelopeId: e.providerRef,
        event: e.type,
        occurredAt: e.occurredAt.toISOString(),
      })),
    });
    return { body, headers: { "content-type": "application/json", [STUB_SIGNATURE_HEADER]: this.sign(body) } };
  }

  parseWebhook(rawBody: string, headers: Headers): EsignEvent[] | null {
    const secret = this.secret();
    const given = headers.get(STUB_SIGNATURE_HEADER);
    if (!secret || !given) return null;
    const expected = Buffer.from(this.sign(rawBody));
    const actual = Buffer.from(given);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      return null;
    }
    const parsed = WebhookBody.safeParse(json);
    if (!parsed.success) return null;
    return parsed.data.events.map((e) => ({
      eventId: e.id,
      providerRef: e.envelopeId,
      type: e.event,
      occurredAt: new Date(e.occurredAt),
    }));
  }
}
