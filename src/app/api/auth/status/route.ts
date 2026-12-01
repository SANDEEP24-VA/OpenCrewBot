import { NextResponse, type NextRequest } from "next/server";
import { AUTH_MODE, SESSION_COOKIE_NAME, ownerAuthRequired, verifySession } from "@/lib/server/auth";

export async function GET(request: NextRequest) {
  const session = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  return NextResponse.json({
    mode: AUTH_MODE(),
    authRequired: ownerAuthRequired(),
    authenticated: ownerAuthRequired() ? verifySession(session) : true,
    // never expose username/password/secret
  });
}
