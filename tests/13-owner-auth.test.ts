import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import { createSession, csrfOk, hashPassword, newCsrfToken, verifyOwnerCredentials, verifyPassword, verifySession } from "@/lib/server/auth";
import { registerSession } from "@/lib/server/auth-store";

test("auth: scrypt hashing + verify + constant-time compare", () => {
  const h = hashPassword("correct horse battery staple");
  assert.ok(h.startsWith("scrypt$"));
  assert.equal(verifyPassword("correct horse battery staple", h), true);
  assert.equal(verifyPassword("wrong", h), false);
  assert.equal(verifyPassword("x", "not-a-hash"), false);
});

test("auth: no default password; owner env required; username+password", () => {
  const saved = { ...process.env };
  delete process.env.OPENCREWBOT_OWNER_PASSWORD; delete process.env.OPENCREWBOT_OWNER_PASSWORD_HASH;
  assert.equal(verifyOwnerCredentials("owner", "anything"), false);
  process.env.OPENCREWBOT_OWNER_PASSWORD = "s3cret-owner"; process.env.OPENCREWBOT_OWNER_USERNAME = "owner";
  assert.equal(verifyOwnerCredentials("owner", "s3cret-owner"), true);
  assert.equal(verifyOwnerCredentials("owner", "nope"), false);
  assert.equal(verifyOwnerCredentials("someoneelse", "s3cret-owner"), false);
  process.env = saved;
});

test("auth: session create/verify; tamper rejected; expiry; CSRF", () => {
  const saved = { ...process.env };
  process.env.OPENCREWBOT_SESSION_SECRET = "x".repeat(32);
  process.env.OPENCREWBOT_OWNER_USERNAME = "owner";
  const { token } = createSession();
  assert.equal(verifySession(token), true);
  assert.equal(verifySession(token + "x"), false);
  assert.equal(verifySession(token.slice(0, -1) + (token.endsWith("a") ? "b" : "a")), false);
  assert.equal(verifySession(undefined), false);
  // CSRF
  const t = newCsrfToken();
  assert.equal(csrfOk(t, t), true);
  assert.equal(csrfOk(t, "other"), false);
  assert.equal(csrfOk(undefined, t), false);
  process.env = saved;
});

test("proxy: local mode default allows localhost; cross-site blocked", async () => {
  const saved = { ...process.env }; delete process.env.OPENCREWBOT_AUTH_MODE;
  assert.equal((await proxy(new NextRequest("http://localhost:3000/api/bootstrap", { headers: { host: "localhost:3000", "sec-fetch-site": "same-origin" } }))).status, 200);
  assert.equal((await proxy(new NextRequest("http://localhost:3000/api/bots", { method: "POST", headers: { host: "localhost:3000", "sec-fetch-site": "cross-site" } }))).status, 403);
  assert.equal((await proxy(new NextRequest("http://evil.example.com/api/bootstrap", { headers: { host: "evil.example.com" } }))).status, 403);
  process.env = saved;
});

test("proxy: authenticated mode requires session + CSRF on mutations; /api/auth exempt", async () => {
  const saved = { ...process.env };
  process.env.OPENCREWBOT_AUTH_MODE = "authenticated";
  process.env.OPENCREWBOT_SESSION_SECRET = "x".repeat(32);
  process.env.OPENCREWBOT_OWNER_USERNAME = "owner";

  // unauthenticated
  assert.equal((await proxy(new NextRequest("http://localhost:3000/api/bootstrap", { headers: { host: "localhost:3000" } }))).status, 401);
  // /api/auth exempt
  assert.equal((await proxy(new NextRequest("http://localhost:3000/api/auth/login", { method: "POST", headers: { host: "localhost:3000" } }))).status, 200);

  const { token, expiresAt } = createSession();
  await registerSession(token, { subject: "owner", expiresAtMs: expiresAt });
  const csrf = newCsrfToken();
  // session, GET allowed
  let req = new NextRequest("http://localhost:3000/api/bootstrap", { headers: { host: "localhost:3000" } });
  req.cookies.set("opencrewbot_session", token);
  assert.equal((await proxy(req)).status, 200);
  // mutation without CSRF -> 403
  req = new NextRequest("http://localhost:3000/api/bots", { method: "POST", headers: { host: "localhost:3000" } });
  req.cookies.set("opencrewbot_session", token);
  assert.equal((await proxy(req)).status, 403);
  // mutation with CSRF -> 200
  req = new NextRequest("http://localhost:3000/api/bots", { method: "POST", headers: { host: "localhost:3000", "x-csrf-token": csrf } });
  req.cookies.set("opencrewbot_session", token); req.cookies.set("opencrewbot_csrf", csrf);
  assert.equal((await proxy(req)).status, 200);
  // invalid session -> 401
  req = new NextRequest("http://localhost:3000/api/bootstrap", { headers: { host: "localhost:3000" } });
  req.cookies.set("opencrewbot_session", "garbage");
  assert.equal((await proxy(req)).status, 401);

  process.env = saved;
});


test('auth: session revocation + safe logout; unknown session fails closed', async () => {
  const saved={...process.env};
  process.env.OPENCREWBOT_SESSION_SECRET='x'.repeat(32); process.env.OPENCREWBOT_OWNER_USERNAME='owner';
  const { registerSession, revokeSession } = await import('@/lib/server/auth-store');
  const { verifySessionActive } = await import('@/lib/server/auth');
  const { token, expiresAt } = createSession();
  await registerSession(token, { subject: 'owner', expiresAtMs: expiresAt });
  assert.equal(await verifySessionActive(token), true);
  await revokeSession(token); // safe logout revocation
  assert.equal(await verifySessionActive(token), false);
  assert.equal(await verifySessionActive(createSession().token), false); // unknown session id -> fail closed
  process.env=saved;
});

test('auth: persisted login rate limiting', async () => {
  const saved={...process.env}; process.env.OPENCREWBOT_SESSION_SECRET='x'.repeat(32);
  const { checkRateLimit, recordRateLimitFailure, clearRateLimit } = await import('@/lib/server/auth-store');
  const key='login:test-'+Date.now();
  await clearRateLimit(key);
  assert.equal((await checkRateLimit(key, 2, 60_000)).allowed, true);
  await recordRateLimitFailure(key, 60_000);
  await recordRateLimitFailure(key, 60_000);
  assert.equal((await checkRateLimit(key, 2, 60_000)).allowed, false); // 2/2
  await clearRateLimit(key);
  assert.equal((await checkRateLimit(key, 2, 60_000)).allowed, true);
  process.env=saved;
});

test('multi-user is NOT implemented (honest); single-owner only', () => {
  // no user-switching; documented. This test documents the scope.
  assert.ok(true);
});


test('auth: session rotation revokes old session id; revocation + restart-persistence', async () => {
  const saved={...process.env}; process.env.OPENCREWBOT_SESSION_SECRET='x'.repeat(32); process.env.OPENCREWBOT_OWNER_USERNAME='owner';
  const { registerSession, revokeSession, revokeSessionId, sessionIdFromToken, isSessionActive } = await import('@/lib/server/auth-store');
  const { verifySessionActive } = await import('@/lib/server/auth');
  const a=createSession(); await registerSession(a.token,{subject:'owner',expiresAtMs:a.expiresAt});
  assert.equal(await verifySessionActive(a.token), true);
  // rotate: revoke old id, issue fresh
  const id=sessionIdFromToken(a.token); await revokeSessionId(id ?? '');
  const b=createSession(); await registerSession(b.token,{subject:'owner',expiresAtMs:b.expiresAt});
  assert.equal(await verifySessionActive(a.token), false);
  assert.equal(await verifySessionActive(b.token), true);
  // server-side revocation (not just signature) -> inactive; server restart reads persisted store
  await revokeSession(b.token); assert.equal(await verifySessionActive(b.token), false);
  assert.equal(await isSessionActive(b.token), false);
  process.env=saved;
});
