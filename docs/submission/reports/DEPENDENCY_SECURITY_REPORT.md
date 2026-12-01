# Dependency Security Report (actual results)

**Project:** OpenCrewBot 2.0 · **Next.js 16.4.6** · **Node 24** · **pnpm 11.21.0**
**Generated:** see `docs/submission/evidence/dependency-security.json` (machine-readable, sanitized).

## Commands (reproducible)

```bash
pnpm install --frozen-lockfile
pnpm audit                 # full tree
pnpm audit --prod          # production dependencies
pnpm audit --audit-level=high          # CI gate
pnpm audit --prod --audit-level=high   # CI gate (prod)
pnpm outdated              # informational
pnpm why <package>         # direct vs transitive, installed version, full path
```

## Actual current result

| Scope | critical | high | moderate | low | total |
|---|---|---|---|---|---|
| `pnpm audit` (full tree) | **0** | **0** | **0** | **0** | **0** |
| `pnpm audit --prod` | **0** | **0** | **0** | **0** | **0** |

> **No claim of "always safe."** This is the result of a real audit on this checkout at generation time. `pnpm outdated` shows newer releases exist for non-security reasons; we did **not** indiscriminately upgrade Mastra/Composio. We are **not** claiming all vulnerabilities will always be absent; the CI gate re-runs the audit on every build. A non-blocking `pnpm peers check` warning about `zod` range pinning exists (see *Residual notes*) — it is a peer-range advisory, not a known vulnerability, and `tsc`/tests/build pass.

## Baseline vs. remediated

| Stage | critical | high | moderate | low | total |
|---|---|---|---|---|---|
| Mission start (reported) | 0 | 9 | 8 | 0 | **17** |
| After targeted remediation (this checkout) | 0 | 0 | 0 | 0 | **0** |

### What was remediated (targeted, compatible, not indiscriminate)

1. **`@mastra/agent-browser` 0.5.3 → 0.7.0** (direct dependency). **This is the key remediation.** `@mastra/agent-browser@0.5.3` pulled `agent-browser → webdriverio → @puppeteer/browsers → extract-zip` plus `undici@6.x`, `glob@13`, etc. `@mastra/agent-browser@0.7.0` depends only on `playwright-core ^1.64.1`. The entire vulnerable subtree is removed:
   - **`extract-zip` 2.0.1 eliminated** (GHSA-jmr9-qjv8-65gv, GHSA-7pqw-9j4j-h8q3). `extract-zip` has *no patched release* (registry max 2.0.1; advisory says `>=2.0.2`). We did **not** need a `extract-zip` override because it is no longer in the tree. **Browserbase functionality is NOT removed**: `@mastra/agent-browser` `AgentBrowser` still connects over CDP to a Browserbase session (`src/lib/server/runtime.ts`, `src/lib/server/browserbase.ts`); `onLaunch`/`onClose`/`cdpUrl`/`scope`/`excludeTools` remain supported by `@mastra/core` `BrowserConfig`. Type-check + unit + E2E verified.
   - `undici@6.x` paths removed; `@wdio/*`, `@puppeteer/browsers`, `node-simctl`, `rimraf@5→glob@13`, `@hono/node-server` (agent-browser copy) removed.
2. **`undici` → 7.30.1** (pnpm override). Fixes EventSource unbounded-memory (GHSA-4qv8-2p9j-2685), SRI non-lowercase (GHSA-f72v-6w45-q472), unhandled error on excessive content-encodings (GHSA-xjj6-f33q-929c), cache poisoning / cross-origin redirect (GHSA-4w7w-5xrc-9h26), TLS cert validation bypass (GHSA-2m5v-pch6-74hx), TLS 1.2 renegotiation (GHSA-qrxm-fqhp-jwvm), WebSocket PONG buffering (GHSA-9fm3-97px-rjf6), decompress interceptor (GHSA-55wc-3pg8-jfw6). Single `undici@7.30.1`. Used across `@composio`, `@mastra`, `openai`, `@ai-sdk/provider-utils`; our own fetches use Node `fetch`; hard SSRF guards in `src/lib/server/security.ts`.
3. **`@modelcontextprotocol/node` → 2.1.2** + **`@hono/node-server` → 2.1.6** (pnpm overrides). `@modelcontextprotocol/node@2.1.2` declares `@hono/node-server ^1.19.9 || ^2.1.3`. `@hono/node-server@2.1.6` fixes `serveStatic` double-decode middleware bypass (GHSA-rmxm-3fg6-px4f) and later advisories (GHSA-jpvv-r467-5p4w, GHSA-qv5m-9pm6-hqp3). This is a patched-version upgrade **not** an incompatible-major override; peer `hono ^4` satisfied (`hono@4.13.16`). The app is an MCP **client** (`@mastra/mcp`), **not** exposing an MCP server; hard SSRF + localhost binding + `src/proxy.ts` apply.
4. **Removed stale `glob → 13.0.7` override.** GHSA-qxr8-q827-836c vulnerable `>=13.0.5 <=14.0.5`. With `@mastra/agent-browser@0.7.0`, nothing requires `glob@13`; `glob@10` (unaffected) / `glob@14` remain for consumers. No `glob@13` in tree.
5. **Retained existing targeted overrides** (cross-spawn, lodash, follow-redirects, basic-ftp, re2js, minimatch, `@modelcontextprotocol/{client,server}`, hono, `zod@<4.6.6`, `allowBuilds`). **No broad suppression** (`--audit-level=none` not used; no `pnpm.auditConfig.ignore`).

### Direct vs transitive

- **Direct (package.json):** `@mastra/agent-browser` (direct, upgraded 0.5.3→0.7.0). `@mastra/core`, `@mastra/mcp`, `@composio/*`, `next`, `react`, `react-dom`, `zod`, etc. unchanged. `undici`, `@hono/node-server`, `@modelcontextprotocol/*`, `glob`, `extract-zip` are **transitive**; remediated via pnpm `overrides` + subtree removal, not by trusting transitivity.
- **Reachability / production path:** `undici` (HTTP under Mastra/Composio/OpenAI/MCP; app uses hardened `fetch`; not classified harmless merely for being transitive — fixed). `@hono/node-server` (MCP client dependency; localhost; not exposing MCP server; still patched). `extract-zip` (removed). `glob` (removed from vulnerable range).

### Known unpatched exceptions

**None.** There is no currently-known unpatched vulnerability in this checkout. (Previously-documented `extract-zip` exception is **resolved by removing `extract-zip` from the tree**.) If a future advisory has no compatible fix, it must be recorded here with: package, GHSA, path, reachability, mitigation, and **review date**; high/critical with no available fix still fails CI unless a dated, documented exception is added.

### Residual notes (not vulnerabilities)

- `pnpm peers check` reports an `zod` peer-range note (installed `4.6.7`, some peers list `4.6.6`); `zod@<4.6.6→4.6.6` override + `^4.6.7` direct; `tsc` + tests + build pass; **no known vulnerability**.
- `pnpm outdated` lists non-security newer versions; intentionally not bumped.

## CI dependency security gate

`.github/workflows/ci.yml` job `security-audit` (separate from offline tests, E2E, live): `pnpm install --frozen-lockfile`; **`pnpm audit --prod --audit-level=high`** (prod high+critical fail); **`pnpm audit --audit-level=high`** (full-tree high+critical fail); `pnpm outdated || true` (informational); security regression tests. Live-integration secrets are only GitHub Actions secrets. **No silent suppression.**

## Re-verification

```bash
pnpm install --frozen-lockfile && pnpm audit --prod && pnpm audit && pnpm exec tsc --noEmit && pnpm lint && pnpm test && pnpm build
```

Machine-readable: `docs/submission/evidence/dependency-security.json`.
