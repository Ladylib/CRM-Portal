import { describe, expect, it } from "vitest";
import { recordAudit } from "@/features/audit/server/audit";
import { db } from "@/server/db";
import { makeUser } from "./helpers";

describe("audit log", () => {
  it("records entries with actor and metadata", async () => {
    const user = await makeUser();
    await recordAudit(
      { action: "test.event", actorId: user.id, actorRole: user.role, metadata: { n: 1 } },
      { meta: { ip: "127.0.0.1" } },
    );
    const row = await db.auditLog.findFirstOrThrow({ where: { actorId: user.id, action: "test.event" } });
    expect(row.ip).toBe("127.0.0.1");
    expect(row.metadata).toEqual({ n: 1 });
  });

  it("is append-only: UPDATE is rejected by the database", async () => {
    const user = await makeUser();
    await recordAudit({ action: "test.immutable", actorId: user.id });
    const row = await db.auditLog.findFirstOrThrow({ where: { actorId: user.id } });
    await expect(db.auditLog.update({ where: { id: row.id }, data: { action: "tampered" } })).rejects.toThrow(
      /append-only/,
    );
  });

  it("is append-only: DELETE and TRUNCATE are rejected", async () => {
    const user = await makeUser();
    await recordAudit({ action: "test.immutable", actorId: user.id });
    await expect(db.auditLog.deleteMany({ where: { actorId: user.id } })).rejects.toThrow(/append-only/);
    await expect(db.$executeRawUnsafe('TRUNCATE "AuditLog"')).rejects.toThrow(/append-only/);
  });

  it("prevents deleting a user who has audit history", async () => {
    const user = await makeUser();
    await recordAudit({ action: "test.event", actorId: user.id });
    await expect(db.user.delete({ where: { id: user.id } })).rejects.toThrow();
  });
});
