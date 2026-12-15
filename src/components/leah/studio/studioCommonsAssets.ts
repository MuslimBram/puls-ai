export type StudioAsset = {
  id: string;
  kind: "image" | "video";
  title: string;
  url: string;
  sourceUrl: string;
  author: string;
  license: string;
  licenseUrl: string;
  thumbnailUrl?: string;
};

type Meta = Record<string, { value?: string } | undefined>;
type Page = { pageid?: number; title?: string; index?: number; imageinfo?: Array<{
  url?: string; descriptionurl?: string; mime?: string; thumburl?: string; extmetadata?: Meta;
}> };
export type AssetKind = StudioAsset["kind"] | "all";

function safeUrl(value: string | undefined, host: string, path: RegExp): string | undefined {
  try {
    const url = new URL(value ?? "");
    if (url.origin === `https://${host}` && !url.username && !url.password && path.test(url.pathname)) {
      return url.href;
    }
  } catch { /* invalid metadata */ }
}

function asText(value = "") {
  // Do not parse or mount third-party HTML. Commons attribution often wraps an author in an anchor.
  return value.replace(/<[^>]*>/g, " ").replace(/&(?:nbsp|#160);/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim().slice(0, 240);
}

function readLicense(metadata: Meta) {
  const declared = metadata.LicenseShortName?.value?.trim() ?? "";
  if (/(?:\bNC\b|\bND\b|non.?commercial|no derivatives)/i.test(declared)) return null;
  const value = metadata.LicenseUrl?.value?.replace(/^http:/, "https:");
  const publicDomain = safeUrl(value, "creativecommons.org", /^\/publicdomain\/(?:zero|mark)\/1\.0\/?$/);
  if (publicDomain && /^(?:CC0|public domain|PDM)/i.test(declared)) {
    return { license: /\/zero\//.test(publicDomain) ? "CC0 1.0" : "Public Domain Mark 1.0", licenseUrl: publicDomain };
  }
  const cc = safeUrl(value, "creativecommons.org", /^\/licenses\/by(?:-sa)?\/(?:[1-4]\.0|2\.5)\/?$/);
  if (!cc) return null;
  const match = new URL(cc).pathname.match(/^\/licenses\/(by(?:-sa)?)\/((?:[1-4]\.0|2\.5))/);
  if (!match || declared.toUpperCase() !== `CC ${match[1].toUpperCase()} ${match[2]}`) return null;
  return { license: declared, licenseUrl: cc };
}

export function parseCommonsPage(page: Page): StudioAsset | null {
  const file = page.imageinfo?.[0];
  if (!file || !page.pageid || !page.title?.startsWith("File:")) return null;
  const kind = /^(image\/(?:jpeg|png|webp|gif))$/.test(file.mime ?? "") ? "image"
    : /^video\/(?:webm|ogg|mp4)$/.test(file.mime ?? "") ? "video" : null;
  const url = safeUrl(file.url, "upload.wikimedia.org", /^\/wikipedia\/commons\//);
  const sourceUrl = safeUrl(file.descriptionurl, "commons.wikimedia.org", /^\/wiki\/File:/);
  const terms = readLicense(file.extmetadata ?? {});
  const author = asText(file.extmetadata?.Artist?.value);
  if (!kind || !url || !sourceUrl || !terms || (terms.license.startsWith("CC BY") && !author)) return null;
  const thumbnailUrl = safeUrl(file.thumburl, "upload.wikimedia.org", /^\/wikipedia\/commons\//);
  return {
    id: `commons-${page.pageid}`, kind, url, sourceUrl, ...terms, thumbnailUrl,
    title: asText(page.title.slice(5).replaceAll("_", " ")),
    author: author || "Autor i paspecifikuar",
  };
}

export async function findStudioAssets(
  query: string, kind: AssetKind = "all", signal?: AbortSignal, fetcher: typeof fetch = fetch,
): Promise<{ assets: StudioAsset[]; partial: boolean }> {
  const input = query.trim().slice(0, 120).replace(/[:*"]/g, " ");
  if (input.trim().length < 2) return { assets: [], partial: false };
  const kinds: StudioAsset["kind"][] = kind === "all" ? ["image", "video"] : [kind];
  const outcomes = await Promise.allSettled(kinds.map(async (type) => {
    const params = new URLSearchParams({
      origin: "*", action: "query", format: "json", formatversion: "2", generator: "search",
      gsrsearch: `${input.trim()} filetype:${type === "image" ? "bitmap" : "video"}`,
      gsrnamespace: "6", gsrlimit: "18", prop: "imageinfo", iiprop: "url|mime|extmetadata",
      iiurlwidth: "320", iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist",
    });
    const response = await fetcher(`https://commons.wikimedia.org/w/api.php?${params}`, { signal, credentials: "omit" });
    if (!response.ok) throw new Error(`Commons HTTP ${response.status}`);
    const body: { error?: unknown; query?: { pages?: Page[] } } = await response.json();
    if (!body || typeof body !== "object" || body.error) throw new Error("Commons response unavailable");
    return (body.query?.pages ?? []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map(parseCommonsPage).filter((item): item is StudioAsset => item !== null && item.kind === type).slice(0, 12);
  }));
  if (signal?.aborted) throw new DOMException("Search canceled", "AbortError");
  const success = outcomes.filter((result): result is PromiseFulfilledResult<StudioAsset[]> => result.status === "fulfilled");
  if (!success.length) throw new Error("Wikimedia Commons nuk u përgjigj. Provo përsëri.");
  return { assets: success.flatMap((result) => result.value), partial: success.length < outcomes.length };
}
