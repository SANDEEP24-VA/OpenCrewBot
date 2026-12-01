# Known Limitations & Security Notes

1. **Single-Owner Local Deployment Model:** OpenCrewBot has no multi-user login system. Access control relies on binding `127.0.0.1` in `pnpm dev` / `pnpm start` plus `src/proxy.ts` host and same-origin checks. Do not expose to the public internet without adding real authentication (OIDC/session auth).
2. **Next.js 16.4.0 Security Advisory:** `next build` emits a security advisory warning on `next@16.4.0`. Kept at `16.4.0` per baseline dependency freeze; upgrading `next` is recommended before any non-local deployment.
3. **Unauthenticated GitHub Rate Limits:** Without `GITHUB_TOKEN`, `api.github.com` enforces a strict 60 req/hr shared IP limit. Setting a free read-only `GITHUB_TOKEN` resolves this immediately.
4. **In-Memory SSE Event Bus:** Live browser updates (`bus.ts`) run in-process, which fits single-node local execution; multi-worker horizontal scaling would require Redis/DB pub-sub.
5. **Credential-Gated External Services:** Composio OAuth (Gmail/Slack/Notion), Browserbase cloud browsers, Tavily web search, and Jev routing require external API keys and could not be live-tested without user credentials.
6. **XLSX Scope:** The zero-dependency `.xlsx` reader parses standard `sheet1.xml` with `sharedStrings.xml`, inline strings, stored (`method=0`), and deflate (`method=8`) ZIP entries. Multi-sheet workbooks beyond `sheet1.xml` or encrypted spreadsheets are not supported.
7. **Browser UI E2E:** API route contracts, Next.js build, and React TypeScript/ESLint checks all passed, while interactive browser Playwright UI clicking was not separately executed.
