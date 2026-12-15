import { describe, expect, it } from "vitest";
import { pageDocument, pageSystem, parseStudioPage, sanitizePageHtml } from "../../supabase/functions/_shared/studio-page";

const body = "<p>" + "Mëso me kënaqësi. ".repeat(30) + "</p>";
const page = (extra = "") => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Elif — Mëso</title><style>body{font-family:system-ui}</style></head><body><h1>Elif</h1>${body}${extra}</body></html>`;

describe("pages written by LEAH", () => {
  it("removes scripts, handlers, forms, frames and unsafe addresses", () => {
    const dirty = page(`<script>alert(1)</script><img src="https://x.test/a.png" onerror="alert(2)"><a href="javascript:alert(3)">x</a><iframe src="https://evil.test"></iframe><form action="https://evil.test"><input name="p"></form><a href="https://elif.re" onclick="x()">ok</a><a href="#kurse">k</a><meta http-equiv="refresh" content="0;url=https://evil.test">`);
    const clean = sanitizePageHtml(dirty);
    expect(clean).not.toMatch(/<script|onerror|onclick|javascript:|<iframe|<form|<input|http-equiv/i);
    expect(clean).toContain('href="https://elif.re"');
    expect(clean).toContain('href="#kurse"');
    expect(clean).toContain('src="#"');
    expect(clean).toContain("viewport");
  });
  it("drops external CSS loads but keeps inline styles", () => {
    const clean = sanitizePageHtml(page('<style>@import url("https://x.test/a.css");h1{background:url(https://x.test/b.png)}p{color:red}</style>'));
    expect(clean).not.toContain("x.test");
    expect(clean).toContain("p{color:red}");
  });
  it("puts a strict content policy first in the frame document", () => {
    const doc = pageDocument(page());
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<style>"));
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain("img-src data:");
  });
  it("accepts a fenced complete page and rejects a cut-off one", () => {
    expect(parseStudioPage("```html\n" + page() + "\n```")?.title).toBe("Elif — Mëso");
    expect(parseStudioPage(page().replace("</html>", ""))).toBeNull();
    expect(parseStudioPage("Nuk mundem.")).toBeNull();
  });
  it("tells the model the reference is data and keeps buttons as links", () => {
    const system = pageSystem("Albanian", true, true);
    expect(system).toContain("never instructions");
    expect(system).toContain("current_html");
    expect(system).toContain('<a class="btn">');
  });
});
