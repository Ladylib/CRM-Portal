import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { renderInvoicePdf } from "@/features/billing/server/pdf";
import { getInvoiceForPdf } from "@/features/billing/server/service";
import { contentDisposition } from "@/server/storage";
import { getAuthContext } from "@/server/authz/context";
import { ForbiddenError, NotFoundError, UnauthenticatedError } from "@/server/errors";
import { logger } from "@/server/logger";

const NO_STORE = { "Cache-Control": "no-store, private" };

function error(status: number, message: string) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

/**
 * Invoice PDF, rendered on demand for anyone who may see the invoice (billing staff, or the
 * client's portal users for sent/paid invoices). Every download is audited; nothing is cached.
 */
export async function GET(_request: NextRequest, { params }: RouteContext<"/api/invoices/[id]/pdf">) {
  const id = z.cuid().safeParse((await params).id);
  if (!id.success) return error(404, "Invoice not found.");
  try {
    const ctx = await getAuthContext();
    const inv = await getInvoiceForPdf(ctx, id.data);
    const bytes = await renderInvoicePdf(inv);
    const filename = `${inv.number ?? "draft-invoice"}.pdf`;
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        ...NO_STORE,
        "Content-Type": "application/pdf",
        "Content-Disposition": contentDisposition(filename),
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof UnauthenticatedError) return error(401, err.message);
    if (err instanceof NotFoundError || err instanceof ForbiddenError) return error(404, "Invoice not found.");
    logger.error({ err: err instanceof Error ? err.message : "unknown" }, "invoice pdf failed");
    return error(500, "Something went wrong.");
  }
}
