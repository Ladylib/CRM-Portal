/** Provider-reported lifecycle events, mapped 1:1 onto SignatureStatus. */
export const ESIGN_EVENT_TYPES = ["SENT", "VIEWED", "SIGNED", "DECLINED", "EXPIRED", "VOIDED"] as const;
export type EsignEventType = (typeof ESIGN_EVENT_TYPES)[number];

export type EsignEvent = {
  /** Provider's unique event ID: the idempotency key (WebhookEvent.externalId). */
  eventId: string;
  /** Provider's envelope ID (SignatureRequest.providerRef). */
  providerRef: string;
  type: EsignEventType;
  occurredAt: Date;
};

export type SendEnvelopeInput = {
  /** Our SignatureRequest ID, so the provider can echo it back. */
  reference: string;
  subject: string;
  document: { bytes: Uint8Array; filename: string; mimeType: string };
  signer: { name: string; email: string };
};

export interface EsignProvider {
  readonly name: string;
  /**
   * True when signing happens on our own portal page (the stub). Real providers return false
   * and the portal sends the signer to `signingUrl` instead.
   */
  readonly embeddedSigning: boolean;
  send(input: SendEnvelopeInput): Promise<{ providerRef: string }>;
  void(providerRef: string): Promise<void>;
  signingUrl(providerRef: string, returnUrl: string): Promise<string | null>;
  /** Verifies the webhook's signature and parses it. Returns null when it isn't authentic. */
  parseWebhook(rawBody: string, headers: Headers): EsignEvent[] | null;
}
