import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { issueDownloadUrl } from "@/features/documents/server/service";
import { DOWNLOAD_URL_TTL_SECONDS } from "@/server/storage";
import { getAuthContext } from "@/server/authz/context";
import { AppError, ForbiddenError, NotFoundError, UnauthenticatedError, ValidationError } from "@/server/errors";
import { logger } from "@/server/logger";

const NO_STORE = { "Cache-Control": "no-store" };

function error(status: number, message: string) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

/**
 * Issues a 60-second presigned download URL for a document the caller may see (audited).
 * Browsers following a link are redirected to it; `Accept: application/json` gets `{ url }`.
 */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/files/[id]/url">) {
  const id = z.cuid().safeParse((await params).id);
  if (!id.success) return error(404, "Document not found.");
  try {
    const ctx = await getAuthContext();
    const url = await issueDownloadUrl(ctx, id.data);
    if (request.headers.get("accept")?.includes("application/json")) {
      return NextResponse.json({ url, expiresIn: DOWNLOAD_URL_TTL_SECONDS }, { headers: NO_STORE });
    }
    return NextResponse.redirect(url, { status: 303, headers: NO_STORE });
  } catch (err) {
    if (err instanceof UnauthenticatedError) return error(401, err.message);
    // Role denials look like missing documents too: nothing here reveals whether an ID exists.
    if (err instanceof NotFoundError || err instanceof ForbiddenError) return error(404, "Document not found.");
    if (err instanceof ValidationError) return error(409, err.message);
    if (err instanceof AppError) return error(400, err.message);
    logger.error({ err: err instanceof Error ? err.message : "unknown" }, "download url failed");
    return error(500, "Something went wrong.");
  }
}
