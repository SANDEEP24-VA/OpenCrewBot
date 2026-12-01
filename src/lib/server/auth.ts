// Secure single-owner authentication for authenticated deployment mode.
//
// Two modes (OPENCREWBOT_AUTH_MODE):
//   "local" (default)       -> localhost-only, no login (existing behavior; 127.0.0.1 binding + proxy host/origin)
//   "authenticated"         -> require owner login; secure session cookie; CSRF; no public self-registration
//
// Owner credentials come from environment; never hardcoded. No secrets in tracked files.
// Password hashing: vetted Node `crypto.scrypt`. Sessions: HMAC-signed, HttpOnly, SameSite=Lax, Secure in HTTPS.
// Multi-user is NOT implemented (documented); this is secure SINGLE-OWNER auth.
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const AUTH_MODE = () => (process.env.OPENCREWBOT_AUTH_MODE === "authenticated" ? "authenticated" : "local");
export const ownerAuthRequired = () => AUTH_MODE() === "authenticated";

const SESSION_COOKIE = "opencrewbot_session";
const CSRF_COOKIE = "opencrewbot_csrf";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function sessionSecret(): string {
  const s = process.env.OPENCREWBOT_SESSION_SECRET;
  if (!s || s.length < 16) throw new Error("OPENCREWBOT_SESSION_SECRET (>=16 chars) required in authenticated mode.");
  return s;
}

function ownerUsername(): string { return (process.env.OPENCREWBOT_OWNER_USERNAME || "owner").trim(); }

/** scrypt password hash: `scrypt$N$salt$hash`. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hash] = parts;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

/** Owner password: pre-hashed `OPENCREWBOT_OWNER_PASSWORD_HASH` or plain `OPENCREWBOT_OWNER_PASSWORD` (hashed in-memory; not stored in tracked files). */
function ownerPasswordValid(password: string): boolean {
  const hashed = process.env.OPENCREWBOT_OWNER_PASSWORD_HASH;
  if (hashed) return verifyPassword(password, hashed);
  const plain = process.env.OPENCREWBOT_OWNER_PASSWORD;
  if (!plain) return false; // no default password
  const a = scryptSync(password, "owner", 64);
  const b = scryptSync(plain, "owner", 64);
  return timingSafeEqual(a, b);
}

export function verifyOwnerCredentials(username: string, password: string): boolean {
  const u = username.trim().toLowerCase() === ownerUsername().toLowerCase();
  // constant-time-ish; verify password regardless of username result
  const p = ownerPasswordValid(password);
  return u && p;
}

function b64url(buf: Buffer | string): string { return Buffer.from(buf).toString("base64url"); }

function sign(payload: string): string { return createHmac("sha256", sessionSecret()).update(payload).digest("base64url"); }

export function createSession(username = ownerUsername()): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = b64url(JSON.stringify({ u: username, exp: expiresAt, iat: Date.now(), n: randomBytes(8).toString("hex") }));
  const token = `${payload}.${sign(payload)}`;
  return { token, expiresAt };
}

export function verifySession(token: string | undefined | null): boolean {
  if (!token) return false;
  const dot = token.lastIndexOf(".");
  if (dot < 1) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(payload);
  const a = Buffer.from(sig); const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u: string; exp: number };
    return data.u === ownerUsername() && typeof data.exp === "number" && data.exp > Date.now();
  } catch { return false; }
}


/** Active session check: valid signature + not expired + not revoked server-side (fail closed). */
export async function verifySessionActive(token: string | undefined | null): Promise<boolean> {
  if (!verifySession(token)) return false;
  const { isSessionActive } = await import("./auth-store");
  return isSessionActive(token ?? undefined);
}

/** Owner username for server-side session subject. */
export function ownerName(): string { return ownerUsername(); }

export const SESSION_COOKIE_NAME = SESSION_COOKIE;
export const CSRF_COOKIE_NAME = CSRF_COOKIE;

export function newCsrfToken(): string { return randomBytes(24).toString("hex"); }

/** Constant-time CSRF compare. */
export function csrfOk(cookieToken: string | undefined, headerToken: string | undefined, formToken?: string): boolean {
  const a = cookieToken ?? ""; const b = headerToken ?? formToken ?? "";
  if (!a || a.length !== b.length) return false;
  try { return timingSafeEqual(Buffer.from(a), Buffer.from(b)); } catch { return false; }
}
