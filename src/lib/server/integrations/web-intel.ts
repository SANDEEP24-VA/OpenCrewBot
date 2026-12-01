// Live Web Intelligence Integration (SSRF-safe HTTP fetcher + structured HTML/link
// extractor). Works with zero paid keys on public sites (e.g., meetuniversity.com)
// and wraps all fetched content in prompt-injection boundaries.
import { assertSafeUrl, wrapUntrustedContent } from "../security";

export interface WebPageIntel {
  url: string;
  finalUrl: string;
  status: number;
  title: string;
  metaDescription: string;
  headings: string[];
  links: Array<{ text: string; href: string }>;
  textExcerpt: string;
  wrappedContent: string;
  injectionSignals: string[];
  fetchedAt: string;
}

function stripTags(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export async function fetchWebIntel(rawUrl: string, timeoutMs = 12_000, signal?: AbortSignal): Promise<WebPageIntel> {
  signal?.throwIfAborted();
  const safeUrl = await assertSafeUrl(rawUrl);
  const fetchedAt = new Date().toISOString();

  // SSRF-safe redirect handling: follow manually, validate EVERY hop's
  // destination via assertSafeUrl BEFORE issuing the next request. No
  // credentials are sent; only static non-secret headers. Capped hops.
  const HOPS = 5;
  const headers = {
    "User-Agent": "OpenCrewBot/2.0 (+https://github.com/Studio1-OSS/OpenCrewBot)",
    Accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5",
  };
  const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  let current = safeUrl;
  let res: Response;
  for (let hop = 0; ; hop++) {
    signal?.throwIfAborted();
    await assertSafeUrl(current.toString()); // re-validate (DNS) each hop
    res = await fetch(current.toString(), { method: "GET", headers, redirect: "manual", signal: combined });
    const isRedirect = res.status >= 300 && res.status < 400;
    const location = res.headers.get("location");
    if (isRedirect && location) {
      if (hop >= HOPS) throw new Error(`Too many redirects (>${HOPS}).`);
      const next = new URL(location, current);
      await assertSafeUrl(next.toString()); // validate destination BEFORE requesting it
      current = next;
      continue;
    }
    break;
  }

  // Final destination also verified
  if (res!.url) await assertSafeUrl(res!.url);

  const rawBody = await res.text();
  const titleMatch = rawBody.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]).slice(0, 200) : safeUrl.hostname;

  const descMatch =
    rawBody.match(/<meta\b[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i) ??
    rawBody.match(/<meta\b[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i);
  const metaDescription = descMatch ? descMatch[1].trim().slice(0, 400) : "";

  const headings = [...rawBody.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)]
    .map((m) => stripTags(m[1]))
    .filter(Boolean)
    .slice(0, 20);

  const links: Array<{ text: string; href: string }> = [];
  const seen = new Set<string>();
  for (const m of rawBody.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const resolved = new URL(m[1], res.url || safeUrl.toString()).toString();
      if (!resolved.startsWith("http")) continue;
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      const text = stripTags(m[2]).slice(0, 80);
      if (text) links.push({ text, href: resolved });
      if (links.length >= 25) break;
    } catch {
      // skip invalid href
    }
  }

  const textExcerpt = stripTags(rawBody).slice(0, 5000);
  const { wrapped, signals } = wrapUntrustedContent(res.url || safeUrl.toString(), textExcerpt);

  return {
    url: safeUrl.toString(),
    finalUrl: res.url || safeUrl.toString(),
    status: res.status,
    title,
    metaDescription,
    headings,
    links,
    textExcerpt,
    wrappedContent: wrapped,
    injectionSignals: signals,
    fetchedAt,
  };
}
