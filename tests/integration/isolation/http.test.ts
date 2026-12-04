/**
 * HTTP-level isolation for the download-URL route: the route handler is exercised with a real
 * request and the session swapped per test (getAuthContext is the only seam mocked).
 */
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { UploadTargetSchema } from "@/features/documents/schemas";
import { uploadDocument } from "@/features/documents/server/service";
import type { AuthContext } from "@/server/authz/guards";
import { db } from "@/server/db";
import { UnauthenticatedError } from "@/server/errors";
import { categoryId, makeJob, makePortalUser, makeStaff, pdfFile } from "../helpers";

const session = vi.hoisted(() => ({ current: null as AuthContext | null }));
vi.mock("@/server/authz/context", () => ({
  getAuthContext: async () => {
    if (!session.current) throw new UnauthenticatedError();
    return session.current;
  },
}));

const { GET } = await import("@/app/api/files/[id]/url/route");

function get(id: string, accept?: string) {
  return GET(new NextRequest(`http://localhost/api/files/${id}/url`, { headers: accept ? { accept } : {} }), {
    params: Promise.resolve({ id }),
  });
}

let a: Awaited<ReturnType<typeof setup>>;
let b: Awaited<ReturnType<typeof setup>>;

async function setup() {
  const job = await makeJob();
  const portal = await makePortalUser([job.clientId]);
  const cat = await categoryId("BANK");
  const shared = await uploadDocument(
    portal,
    UploadTargetSchema.parse({ engagementId: job.id, categoryId: cat }),
    pdfFile(),
  );
  const hidden = await uploadDocument(
    job.staff,
    UploadTargetSchema.parse({ engagementId: job.id, categoryId: cat }),
    pdfFile("internal.pdf"),
  );
  return { ...job, portal, shared: shared.id, hidden: hidden.id };
}

beforeAll(async () => {
  a = await setup();
  b = await setup();
});

describe("GET /api/files/[id]/url", () => {
  it("requires a session", async () => {
    session.current = null;
    const res = await get(a.shared);
    expect(res.status).toBe(401);
  });

  it("redirects the owner to a 60-second presigned URL, uncached, and audits it", async () => {
    session.current = a.portal;
    const before = await db.auditLog.count({ where: { action: "document.download", entityId: a.shared } });
    const res = await get(a.shared);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("X-Amz-Expires=60");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const json = await get(a.shared, "application/json");
    expect(await json.json()).toMatchObject({ url: expect.stringContaining("X-Amz-Expires=60"), expiresIn: 60 });
    expect(await db.auditLog.count({ where: { action: "document.download", entityId: a.shared } })).toBe(before + 2);
  });

  it("returns 404 for another client's document, a hidden document and junk IDs alike", async () => {
    session.current = a.portal;
    for (const id of [b.shared, b.hidden, a.hidden, "cl0000000000000000000000", "../../etc/passwd"]) {
      const res = await get(id);
      expect(res.status, id).toBe(404);
      expect(await res.json()).toEqual({ error: "Document not found." });
    }
    expect(await db.auditLog.count({ where: { action: "document.download", entityId: b.shared } })).toBe(0);
  });

  it("admins (no document access) get 404 too; preparers get the file", async () => {
    session.current = await makeStaff("ADMIN");
    expect((await get(a.shared)).status).toBe(404);
    session.current = a.staff;
    expect((await get(a.hidden)).status).toBe(303);
  });

  it("refuses files that haven't passed the virus scan", async () => {
    await db.document.update({ where: { id: a.shared }, data: { scanStatus: "PENDING" } });
    session.current = a.portal;
    const res = await get(a.shared);
    expect(res.status).toBe(409);
    await db.document.update({ where: { id: a.shared }, data: { scanStatus: "CLEAN" } });
  });
});
