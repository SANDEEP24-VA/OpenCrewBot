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

export async function fetchWebIntel(rawUrl: string, timeoutMs = 12_000): Promise<WebPageIntel> {
  const safeUrl = await assertSafeUrl(rawUrl);
  const fetchedAt = new Date().toISOString();

  const res = await fetch(safeUrl.toString(), {
    method: "GET",
    headers: {
      "User-Agent": "OpenCrewBot/2.0 (+https://github.com/Studio1-OSS/OpenCrewBot)",
      Accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  });

  // Verify redirect target didn't land on an internal/private address
  if (res.url) {
    await assertSafeUrl(res.url);
  }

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
