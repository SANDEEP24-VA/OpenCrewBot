import { NextResponse, type NextRequest } from "next/server";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from "@/lib/server/auth";

// Safe logout: revoke the server-side session, clear cookies.
export async function POST(request: NextRequest) {
  const session = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  try {
    const { revokeSession } = await import("@/lib/server/auth-store");
    await revokeSession(session);
  } catch { /* still clear cookies */ }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
  res.cookies.set(CSRF_COOKIE_NAME, "", { sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}
