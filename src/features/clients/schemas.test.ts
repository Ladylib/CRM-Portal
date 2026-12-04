import { describe, expect, it } from "vitest";
import { ClientInputSchema, ClientListQuerySchema } from "./schemas";

const J = "cjld2cjxh0000qzrmn831i7rn";

function issues(input: Record<string, unknown>) {
  const r = ClientInputSchema.safeParse({ jurisdictionId: J, ...input });
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join("."), i.message]));
}

describe("ClientInputSchema", () => {
  it("requires first and last name for individuals, legal name for entities", () => {
    expect(issues({ type: "INDIVIDUAL" })).toMatchObject({
      firstName: expect.any(String),
      lastName: expect.any(String),
    });
    expect(issues({ type: "TRUST" })).toMatchObject({ legalName: expect.any(String) });
    expect(issues({ type: "TRUST", legalName: "Jones Family Trust" })).toEqual({});
  });

  it("requires a fiscal year end for companies, as a real day/month pair", () => {
    const co = { type: "COMPANY", legalName: "Acme Ltd" };
    expect(issues(co)).toHaveProperty("fiscalYearEndMonth");
    expect(issues({ ...co, fiscalYearEndMonth: "3" })).toHaveProperty("fiscalYearEndDay");
    expect(issues({ ...co, fiscalYearEndMonth: "4", fiscalYearEndDay: "31" })).toHaveProperty("fiscalYearEndDay");
    expect(issues({ ...co, fiscalYearEndMonth: "2", fiscalYearEndDay: "29" })).toEqual({});
    expect(issues({ ...co, fiscalYearEndMonth: "13", fiscalYearEndDay: "1" })).toHaveProperty("fiscalYearEndMonth");
  });

  it("only allows a date of birth for individuals", () => {
    expect(issues({ type: "PARTNERSHIP", legalName: "A & B", dateOfBirth: "1980-01-01" })).toHaveProperty(
      "dateOfBirth",
    );
    expect(issues({ type: "INDIVIDUAL", firstName: "A", lastName: "B", dateOfBirth: "1980-02-30" })).toHaveProperty(
      "dateOfBirth",
    );
  });

  it("normalises blank form fields to undefined and lower-cases email", () => {
    const v = ClientInputSchema.parse({
      type: "INDIVIDUAL",
      firstName: " Ann ",
      lastName: "Lee",
      jurisdictionId: J,
      email: "Ann@Example.TEST",
      phone: "  ",
      taxId: "",
      managerId: "",
      fiscalYearEndMonth: "",
      fiscalYearEndDay: "",
    });
    expect(v).toMatchObject({ firstName: "Ann", email: "ann@example.test", status: "ACTIVE" });
    expect(v.phone).toBeUndefined();
    expect(v.taxId).toBeUndefined();
    expect(v.managerId).toBeUndefined();
  });

  it("rejects malformed IDs instead of passing them to the database", () => {
    expect(issues({ type: "TRUST", legalName: "T", jurisdictionId: "1; drop table" })).toHaveProperty("jurisdictionId");
    expect(issues({ type: "TRUST", legalName: "T", managerId: "../admin" })).toHaveProperty("managerId");
  });
});

describe("ClientListQuerySchema", () => {
  it("drops invalid filters instead of failing the page", () => {
    expect(ClientListQuerySchema.parse({ type: "X", status: "Y", tagId: "nope", page: "abc" })).toEqual({
      q: undefined,
      type: undefined,
      status: undefined,
      tagId: undefined,
      managerId: undefined,
      page: 1,
    });
    expect(ClientListQuerySchema.parse({ q: "  smith ", page: "3" })).toMatchObject({ q: "smith", page: 3 });
  });
});
