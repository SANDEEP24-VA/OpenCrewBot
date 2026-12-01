import { NextResponse, type NextRequest } from "next/server";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME, createSession, newCsrfToken, ownerAuthRequired, verifyOwnerCredentials } from "@/lib/server/auth";

const MAX_ATTEMPTS = 8;
const WINDOW_MS = 60_000;

export async function POST(request: NextRequest) {
  if (!ownerAuthRequired()) {
    // local mode: no login required; still succeed gracefully
    return NextResponse.json({ ok: true, mode: "local" });
  }
  const { checkRateLimit, recordRateLimitFailure, clearRateLimit, registerSession } = await import("@/lib/server/auth-store");
  const key = `login:${request.headers.get("x-forwarded-for") ?? "owner"}`;
  const rl = await checkRateLimit(key, MAX_ATTEMPTS, WINDOW_MS);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
  }

  let body: { username?: string; password?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Expected JSON body." }, { status: 400 }); }

  const ok = verifyOwnerCredentials(String(body.username ?? ""), String(body.password ?? ""));
  if (!ok) {
    await recordRateLimitFailure(key, WINDOW_MS);
    return NextResponse.json({ error: "Invalid credentials." }, { status: 401 });
  }
  await clearRateLimit(key);

  // Session rotation: revoke any pre-existing session id before issuing a fresh one.
  const { revokeSession } = await import("@/lib/server/auth-store");
  await revokeSession(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  const { token, expiresAt } = createSession();
  await registerSession(token, {
    subject: String(body.username ?? "owner"),
    expiresAtMs: expiresAt,
    ip: request.headers.get("x-forwarded-for") ?? undefined,
    userAgent: request.headers.get("user-agent") ?? undefined,
  });
  const csrf = newCsrfToken();
  const secure = request.headers.get("x-forwarded-proto") === "https" || new URL(request.url).protocol === "https:";
  const res = NextResponse.json({ ok: true, mode: "authenticated", expiresAt });
  const base = { httpOnly: true, sameSite: "lax" as const, path: "/", secure };
  res.cookies.set(SESSION_COOKIE_NAME, token, { ...base, maxAge: 12 * 60 * 60 });
  res.cookies.set(CSRF_COOKIE_NAME, csrf, { ...base, httpOnly: false, maxAge: 12 * 60 * 60 });
  return res;
}
