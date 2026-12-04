/**
 * E-signature provider boundary. The app only talks to `EsignProvider`; a real provider
 * (DocuSign, Adobe Sign, Dropbox Sign, …) is added by implementing this interface and
 * returning it from `esignProvider()`. Status changes arrive as `EsignEvent`s, from the
 * provider's webhook (`/api/webhooks/esign/<provider>`) or, for the stub, from the portal's
 * built-in signing page.
 */
import { env } from "@/server/env";
import { StubEsignProvider } from "./stub";
import type { EsignProvider } from "./types";

export * from "./types";

let provider: EsignProvider | undefined;

export function esignProvider(): EsignProvider {
  if (!provider) {
    switch (env().ESIGN_PROVIDER) {
      case "stub":
        provider = new StubEsignProvider(() => env().ESIGN_WEBHOOK_SECRET);
        break;
    }
  }
  return provider;
}
