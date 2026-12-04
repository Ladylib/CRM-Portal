export type ScanVerdict =
  { status: "CLEAN" } | { status: "INFECTED"; signature: string } | { status: "ERROR"; reason: string };

export interface VirusScanner {
  readonly name: string;
  scan(file: { bytes: Uint8Array; mimeType: string }): Promise<ScanVerdict>;
}
