import { describe, expect, it } from "vitest";
import type { ClientContext, StaffContext } from "./guards";
import { clientIdScope, clientScope } from "./scope";

const staff: StaffContext = { kind: "staff", userId: "u1", role: "PREPARER", name: "S", email: "s@x.test" };
const client = (clientIds: string[]): ClientContext => ({
  kind: "client",
  userId: "u2",
  role: "CLIENT",
  name: "C",
  email: "c@x.test",
  clientIds,
});

describe("clientScope", () => {
  it("restricts portal users to their linked clients", () => {
    expect(clientScope(client(["a", "b"]))).toEqual({ id: { in: ["a", "b"] } });
    expect(clientIdScope(client(["a"]))).toEqual({ clientId: { in: ["a"] } });
  });

  it("matches nothing (not everything) for a portal user with no links", () => {
    expect(clientScope(client([]))).toEqual({ id: { in: [] } });
    expect(clientIdScope(client([]))).toEqual({ clientId: { in: [] } });
  });

  it("does not filter by record for staff", () => {
    expect(clientScope(staff)).toEqual({});
    expect(clientIdScope(staff)).toEqual({});
  });
});
