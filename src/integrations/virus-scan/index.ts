/**
 * Virus scanning hook. Every uploaded document starts as scanStatus PENDING and is never
 * downloadable until a scanner reports it CLEAN.
 *
 * To plug in a real scanner (ClamAV, a cloud AV API, S3 malware protection), implement
 * `VirusScanner` and return it from `virusScanner()`. Asynchronous scanners can instead leave
 * documents PENDING and report back later through `applyScanResult` in the documents service.
 */
import { env } from "@/server/env";
import { StubVirusScanner } from "./stub";
import type { VirusScanner } from "./types";

export * from "./types";

let scanner: VirusScanner | undefined;

export function virusScanner(): VirusScanner {
  if (!scanner) {
    switch (env().VIRUS_SCANNER) {
      case "stub":
        scanner = new StubVirusScanner();
        break;
    }
  }
  return scanner;
}
