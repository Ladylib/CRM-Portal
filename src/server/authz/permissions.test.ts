import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLE_PERMISSIONS, roleHas, type Permission } from "./permissions";
import { assertCan, canAccessClient, type ClientContext, type StaffContext } from "./guards";
import { ForbiddenError } from "../errors";

describe("role permission matrix", () => {
  it("clients can only use the portal", () => {
    expect([...ROLE_PERMISSIONS.CLIENT]).toEqual(["portal:access"]);
  });

  it("staff never get portal access", () => {
    for (const role of ["PARTNER", "PREPARER", "ADMIN"] as const) {
      expect(roleHas(role, "portal:access")).toBe(false);
    }
  });

  it("admins cannot see sensitive client data or sign off returns", () => {
    const denied: Permission[] = ["client:readSensitive", "client:write", "engagement:signoff", "engagement:write"];
    for (const p of denied) expect(roleHas("ADMIN", p)).toBe(false);
    expect(roleHas("ADMIN", "users:manage")).toBe(true);
    expect(roleHas("ADMIN", "billing:write")).toBe(true);
  });

  it("preparers do client work but not billing writes or admin", () => {
    expect(roleHas("PREPARER", "client:readSensitive")).toBe(true);
    expect(roleHas("PREPARER", "engagement:signoff")).toBe(true);
    expect(roleHas("PREPARER", "billing:write")).toBe(false);
    expect(roleHas("PREPARER", "users:manage")).toBe(false);
    expect(roleHas("PREPARER", "settings:manage")).toBe(false);
  });

  it("partners have every staff permission", () => {
    for (const p of PERMISSIONS.filter((p) => p !== "portal:access")) expect(roleHas("PARTNER", p)).toBe(true);
  });
});

describe("guards", () => {
  const staff: StaffContext = { kind: "staff", userId: "u1", role: "PREPARER", name: "P", email: "p@x.test" };
  const client: ClientContext = { kind: "client", userId: "u2", role: "CLIENT", name: "C", email: "c@x.test", clientIds: ["c1"] };

  it("assertCan throws ForbiddenError when the role lacks the permission", () => {
    expect(() => assertCan(staff, "users:manage")).toThrow(ForbiddenError);
    expect(() => assertCan(staff, "client:read")).not.toThrow();
    expect(() => assertCan(client, "client:read")).toThrow(ForbiddenError);
  });

  it("portal users can only access linked clients", () => {
    expect(canAccessClient(client, "c1")).toBe(true);
    expect(canAccessClient(client, "c2")).toBe(false);
    expect(canAccessClient(staff, "c2")).toBe(true);
  });
});
