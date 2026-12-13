// Firecrawl v2 client shared by every edge function that scans websites.
// v1 was shut down on 2026-12-10 (HTTP 410). Migration guide: https://docs.firecrawl.dev/migrate-to-v2
//
// What changed for our call sites (the rest of the request/response shapes are unchanged):
//   - Base URL is /v2. Paths stay the same (/scrape, /crawl, /crawl/{id}).
//   - Structured extraction would go in `formats` as { type: "json", prompt, schema } and be read
//     from data.json (we do not use it today). "markdown", "html", "links", "summary" and
//     "branding" stay plain strings.
//   - v2 caches scrapes by default; scans want fresh pages, so maxAge defaults to 0 here.

export const FIRECRAWL_API_BASE = "https://api.firecrawl.dev/v2";

export type FirecrawlFormat = string | { type: string; [key: string]: unknown };

export interface FirecrawlScrapeOptions {
  formats?: FirecrawlFormat[];
  onlyMainContent?: boolean;
  /** Milliseconds a cached copy may be reused. 0 = always fetch fresh. */
  maxAge?: number;
  timeout?: number;
  waitFor?: number;
}

export interface FirecrawlCrawlRequest {
  url: string;
  limit?: number;
  scrapeOptions?: FirecrawlScrapeOptions;
  [key: string]: unknown;
}

export interface FirecrawlResult {
  ok: boolean;
  status: number;
  /** Whole parsed JSON body ({} when the body was not JSON). */
  body: Record<string, any>;
  /** body.data when present (scrape: the page document), otherwise null. */
  data: any;
  /** Human readable error, null when ok. */
  error: string | null;
}

function headers(apiKey: string, json: boolean): Record<string, string> {
  const base: Record<string, string> = { Authorization: `Bearer ${apiKey}` };
  if (json) base["Content-Type"] = "application/json";
  return base;
}

export function firecrawlErrorMessage(body: Record<string, any> | null | undefined, status: number): string {
  const fromBody = body?.error ?? body?.message;
  if (typeof fromBody === "string" && fromBody) return fromBody;
  return `Firecrawl request failed (${status})`;
}

async function toResult(res: Response): Promise<FirecrawlResult> {
  const raw = await res.json().catch(() => null);
  const body = raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
  return {
    ok: res.ok,
    status: res.status,
    body,
    data: body.data ?? null,
    error: res.ok ? null : firecrawlErrorMessage(body, res.status),
  };
}

/** POST /v2/scrape. Never throws on HTTP errors; network errors still reject. */
export async function firecrawlScrape(
  apiKey: string,
  url: string,
  options: FirecrawlScrapeOptions = {},
): Promise<FirecrawlResult> {
  const res = await fetch(`${FIRECRAWL_API_BASE}/scrape`, {
    method: "POST",
    headers: headers(apiKey, true),
    body: JSON.stringify({ maxAge: 0, ...options, url }),
  });
  return toResult(res);
}

/** POST /v2/crawl. body.id is the crawl id to poll. */
export async function firecrawlCrawlStart(apiKey: string, request: FirecrawlCrawlRequest): Promise<FirecrawlResult> {
  const { scrapeOptions, ...rest } = request;
  const res = await fetch(`${FIRECRAWL_API_BASE}/crawl`, {
    method: "POST",
    headers: headers(apiKey, true),
    body: JSON.stringify({ ...rest, ...(scrapeOptions ? { scrapeOptions: { maxAge: 0, ...scrapeOptions } } : {}) }),
  });
  return toResult(res);
}

/** GET /v2/crawl/{id}. body.status is scraping | completed | failed | cancelled; data holds the pages so far. */
export async function firecrawlCrawlStatus(apiKey: string, crawlId: string): Promise<FirecrawlResult> {
  const res = await fetch(`${FIRECRAWL_API_BASE}/crawl/${encodeURIComponent(crawlId)}`, {
    headers: headers(apiKey, false),
  });
  return toResult(res);
}
