import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "./auth.config";

/**
 * Coarse route gating only (who goes to which area). It decodes the JWT but does not hit the
 * database: every page, action and route handler still calls getAuthContext(), which is the
 * authoritative check.
 */
const { auth } = NextAuth(authConfig);

const PUBLIC_STAFF = ["/login", "/forgot-password", "/reset-password", "/invite"];
const PUBLIC_PORTAL = ["/portal/login", "/portal/forgot-password", "/portal/reset-password", "/portal/invite"];

const matches = (pathname: string, list: string[]) =>
  list.some((p) => pathname === p || pathname.startsWith(`${p}/`));

export default auth((req) => {
  const { pathname } = req.nextUrl;
  const user = req.auth?.user;
  const isPortal = pathname === "/portal" || pathname.startsWith("/portal/");
  const isPublic = matches(pathname, PUBLIC_STAFF) || matches(pathname, PUBLIC_PORTAL);
  const to = (path: string) => NextResponse.redirect(new URL(path, req.nextUrl.origin));

  if (!user?.id) {
    if (isPublic) return NextResponse.next();
    return to(isPortal ? "/portal/login" : "/login");
  }

  if (user.role === "CLIENT") {
    if (!isPortal) return to("/portal");
    if (matches(pathname, PUBLIC_PORTAL)) return to("/portal");
    return NextResponse.next();
  }

  // Staff
  if (!user.mfa) return pathname === "/mfa/setup" ? NextResponse.next() : to("/mfa/setup");
  if (isPortal || pathname === "/" || pathname === "/mfa/setup" || matches(pathname, PUBLIC_STAFF)) {
    return to("/dashboard");
  }
  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|ico|webp)$).*)"],
};
