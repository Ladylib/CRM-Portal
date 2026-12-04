import { describe, expect, it } from "vitest";
import { checkTransition, type SignoffState } from "./workflow";

const at = (
  status: SignoffState["status"],
  preparedById: string | null = null,
  reviewedById: string | null = null,
): SignoffState => ({
  status,
  preparedById,
  reviewedById,
});

describe("checkTransition", () => {
  it("moves forward one step at a time", () => {
    expect(checkTransition(at("AWAITING_DOCUMENTS"), "IN_PREPARATION", "a")).toMatchObject({ ok: true, effects: [] });
    expect(checkTransition(at("AWAITING_DOCUMENTS"), "IN_REVIEW", "a")).toMatchObject({
      ok: false,
      reason: /in preparation first/,
    });
    expect(checkTransition(at("IN_PREPARATION"), "IN_PREPARATION", "a")).toMatchObject({ ok: false });
  });

  it("treats moving into review as the preparer sign-off", () => {
    expect(checkTransition(at("IN_PREPARATION"), "IN_REVIEW", "a")).toEqual({
      ok: true,
      effects: ["PREPARER_SIGNOFF"],
      requiresSignoffPermission: true,
    });
  });

  it("requires a different person to approve the review", () => {
    expect(checkTransition(at("IN_REVIEW", "a"), "READY_TO_SIGN", "a")).toMatchObject({
      ok: false,
      reason: /someone else/,
    });
    expect(checkTransition(at("IN_REVIEW", "a"), "READY_TO_SIGN", "b")).toMatchObject({
      ok: true,
      effects: ["REVIEWER_SIGNOFF"],
    });
    // Defensive: data in review without a preparer sign-off can't skip it
    expect(checkTransition(at("IN_REVIEW"), "READY_TO_SIGN", "b")).toMatchObject({ ok: false, reason: /preparer/ });
  });

  it("only files reviewed work, then allows closing and reopening", () => {
    expect(checkTransition(at("READY_TO_SIGN", "a", "b"), "FILED", "a")).toMatchObject({
      ok: true,
      effects: ["MARK_FILED"],
    });
    expect(checkTransition(at("READY_TO_SIGN", "a"), "FILED", "a")).toMatchObject({ ok: false, reason: /review/ });
    expect(checkTransition(at("FILED", "a", "b"), "CLOSED", "c")).toMatchObject({
      ok: true,
      requiresSignoffPermission: false,
    });
    expect(checkTransition(at("CLOSED", "a", "b"), "FILED", "c")).toMatchObject({ ok: true, effects: ["REOPEN"] });
  });

  it("clears the sign-offs a backward move invalidates", () => {
    expect(checkTransition(at("READY_TO_SIGN", "a", "b"), "IN_REVIEW", "a")).toMatchObject({
      ok: true,
      effects: ["CLEAR_REVIEWER_SIGNOFF"],
    });
    expect(checkTransition(at("READY_TO_SIGN", "a", "b"), "IN_PREPARATION", "a")).toMatchObject({
      ok: true,
      effects: ["CLEAR_REVIEWER_SIGNOFF", "CLEAR_PREPARER_SIGNOFF"],
    });
    expect(checkTransition(at("IN_REVIEW", "a"), "AWAITING_DOCUMENTS", "a")).toMatchObject({
      ok: true,
      effects: ["CLEAR_PREPARER_SIGNOFF"],
    });
  });

  it("never moves a filed or closed return back into the working pipeline", () => {
    for (const to of ["AWAITING_DOCUMENTS", "IN_PREPARATION", "IN_REVIEW", "READY_TO_SIGN"] as const) {
      expect(checkTransition(at("FILED", "a", "b"), to, "a")).toMatchObject({ ok: false });
      expect(checkTransition(at("CLOSED", "a", "b"), to, "a")).toMatchObject({ ok: false });
    }
  });
});
