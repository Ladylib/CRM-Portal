import { describe, expect, it } from "vitest";
import { InviteUserSchema, LoginSchema, SetPasswordSchema } from "./schemas";

describe("auth schemas", () => {
  it("normalises email to trimmed lower case", () => {
    const r = LoginSchema.parse({ email: "  Pat@Demo.TEST ", password: "x" });
    expect(r.email).toBe("pat@demo.test");
    expect(r.otp).toBeUndefined();
  });

  it("rejects invalid emails", () => {
    expect(LoginSchema.safeParse({ email: "nope", password: "x" }).success).toBe(false);
  });

  it("enforces password length and confirmation", () => {
    const token = "a".repeat(43);
    expect(SetPasswordSchema.safeParse({ token, password: "short", confirmPassword: "short" }).success).toBe(false);
    expect(
      SetPasswordSchema.safeParse({ token, password: "long-enough-pass", confirmPassword: "different-pass!" }).success,
    ).toBe(false);
    expect(
      SetPasswordSchema.safeParse({ token, password: "long-enough-pass", confirmPassword: "long-enough-pass" }).success,
    ).toBe(true);
  });

  it("rejects malformed tokens", () => {
    expect(
      SetPasswordSchema.safeParse({
        token: "../../etc",
        password: "long-enough-pass",
        confirmPassword: "long-enough-pass",
      }).success,
    ).toBe(false);
  });

  it("does not allow inviting CLIENT users from the staff form", () => {
    expect(InviteUserSchema.safeParse({ email: "a@b.test", name: "A", role: "CLIENT" }).success).toBe(false);
  });
});
