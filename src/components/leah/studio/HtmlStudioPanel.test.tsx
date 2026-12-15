import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HtmlStudioPanel } from "./HtmlStudioPanel";

describe("page preview", () => {
  it("shows the page in a locked frame with a policy and no script", () => {
    const html = `<!doctype html><html><head><title>Elif</title></head><body><h1>Elif</h1><script>alert(1)</script>${"<p>Tekst i gjatë për kurset.</p>".repeat(20)}</body></html>`;
    render(<HtmlStudioPanel html={html} />);
    const frame = screen.getByTitle("Parapamja e faqes") as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("");
    const doc = frame.getAttribute("srcdoc") ?? "";
    expect(doc).toContain("Content-Security-Policy");
    expect(doc).not.toContain("<script");
    expect(screen.getByRole("button", { name: /Shkarko HTML/ })).toBeInTheDocument();
  });
});
