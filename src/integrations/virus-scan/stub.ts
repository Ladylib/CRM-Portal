import type { ScanVerdict, VirusScanner } from "./types";

/** The industry-standard harmless test signature every real scanner flags. */
const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

/**
 * Development stub: reports everything CLEAN except files containing the EICAR test string,
 * so the "infected" path can be exercised end to end. NOT a real scanner.
 */
export class StubVirusScanner implements VirusScanner {
  readonly name = "stub";

  async scan(file: { bytes: Uint8Array }): Promise<ScanVerdict> {
    const text = Buffer.from(file.bytes).toString("latin1");
    if (text.includes(EICAR)) return { status: "INFECTED", signature: "EICAR-Test-File" };
    return { status: "CLEAN" };
  }
}

export const EICAR_TEST_STRING = EICAR;
