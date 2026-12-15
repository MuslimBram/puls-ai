import { describe, expect, it, vi } from "vitest";
import { findStudioAssets, parseCommonsPage } from "./studioCommonsAssets";

const sample = {
  title: "File:River.jpg", pageid: 40,
  imageinfo: [{
    url: "https://upload.wikimedia.org/wikipedia/commons/0/01/River.jpg",
    descriptionurl: "https://commons.wikimedia.org/wiki/File:River.jpg",
    thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/0/01/River.jpg/320px-River.jpg",
    mime: "image/jpeg",
    extmetadata: {
      LicenseUrl: { value: "http://creativecommons.org/licenses/by-sa/4.0/" },
      LicenseShortName: { value: "CC BY-SA 4.0" },
      Artist: { value: '<a href="https://commons.wikimedia.org/wiki/User:River">A. River</a>' },
    },
  }],
};
const update = (changes: Partial<typeof sample.imageinfo[0]>) => ({ ...sample, imageinfo: [{ ...sample.imageinfo[0], ...changes }] });

describe("LEAH Commons asset discovery", () => {
  it("accepts and preserves Commons source attribution and a supported license", () => {
    expect(parseCommonsPage(sample)).toMatchObject({ id: "commons-40", kind: "image", license: "CC BY-SA 4.0", author: "A. River", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/" });
  });
  it("rejects malicious origins, unknown license and non-commercial or no-derivatives restrictions", () => {
    expect(parseCommonsPage(update({ url: "https://upload.wikimedia.org.attacker.test/wikipedia/commons/River.jpg" }))).toBeNull();
    expect(parseCommonsPage(update({ descriptionurl: "https://commons.wikimedia.org@attacker.test/wiki/File:River.jpg" }))).toBeNull();
    for (const name of ["CC BY-NC 4.0", "CC BY-ND 4.0", "Unknown"]) {
      expect(parseCommonsPage(update({ extmetadata: { ...sample.imageinfo[0].extmetadata, LicenseShortName: { value: name } } }))).toBeNull();
    }
  });
  it("does not import SVG or non-media pages", () => {
    expect(parseCommonsPage(update({ mime: "image/svg+xml" }))).toBeNull();
    expect(parseCommonsPage({ ...sample, title: "User:Some profile" })).toBeNull();
  });
  it("keeps usable results when only one Commons request succeeds", async () => {
    const lookup = vi.fn().mockResolvedValueOnce(Response.json({ query: { pages: [sample] } })).mockResolvedValueOnce(new Response("", { status: 429 }));
    const data = await findStudioAssets("my place", "all", undefined, lookup);
    expect(data.assets).toHaveLength(1);
    expect(data.partial).toBe(true);
    const url = new URL(lookup.mock.calls[0][0]);
    expect(url.origin).toBe("https://commons.wikimedia.org");
    expect(url.searchParams.get("gsrsearch")).toContain("filetype:bitmap");
    expect(lookup.mock.calls[0][1].credentials).toBe("omit");
  });
  it("surfaces an API failure rather than claiming empty results", async () => {
    const lookup = vi.fn().mockResolvedValue(Response.json({ error: { code: "bad" } }));
    await expect(findStudioAssets("test", "video", undefined, lookup)).rejects.toThrow("Wikimedia Commons");
  });
});
