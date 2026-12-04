import { z } from "zod";

export const RELATIONSHIP_TYPES = [
  "SPOUSE",
  "DEPENDANT",
  "DIRECTOR",
  "SHAREHOLDER",
  "PARTNER",
  "TRUSTEE",
  "BENEFICIARY",
  "RELATED_ENTITY",
] as const;
export type RelationshipTypeValue = (typeof RELATIONSHIP_TYPES)[number];

/**
 * Semantics: `from` IS <type> OF `to` (e.g. John is DIRECTOR of Smith Trading Ltd).
 * `outgoing` is shown on the from-client's page, `incoming` on the to-client's page.
 */
export const RELATIONSHIP_LABELS: Record<
  RelationshipTypeValue,
  { option: string; outgoing: string; incoming: string }
> = {
  SPOUSE: { option: "is spouse / civil partner of", outgoing: "Spouse of", incoming: "Spouse of" },
  DEPENDANT: { option: "is a dependant of", outgoing: "Dependant of", incoming: "Dependant" },
  DIRECTOR: { option: "is a director of", outgoing: "Director of", incoming: "Director" },
  SHAREHOLDER: { option: "is a shareholder of", outgoing: "Shareholder of", incoming: "Shareholder" },
  PARTNER: { option: "is a partner in", outgoing: "Partner in", incoming: "Partner" },
  TRUSTEE: { option: "is a trustee of", outgoing: "Trustee of", incoming: "Trustee" },
  BENEFICIARY: { option: "is a beneficiary of", outgoing: "Beneficiary of", incoming: "Beneficiary" },
  RELATED_ENTITY: { option: "is related to", outgoing: "Related to", incoming: "Related to" },
};

export const AddRelationshipSchema = z.object({
  fromClientId: z.cuid(),
  toClientId: z.cuid({ error: "Choose a client." }),
  type: z.enum(RELATIONSHIP_TYPES, { error: "Choose a relationship." }),
  notes: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => (v ? v : undefined)),
});
export type AddRelationshipInput = z.output<typeof AddRelationshipSchema>;
