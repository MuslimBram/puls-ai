import { describe, expect, it } from "vitest";
import { isStudioPlanKind, normalizeStudioPatch, parseStudioPlan, planSystem } from "../../../../supabase/functions/_shared/leah-studio-plan";

describe("LEAH bounded brief planner", () => {
  it("asks for just one missing detail; accepts no new question after clarification", () => {
    const response = JSON.stringify({ question: "Kush është audienca?", extra: "discard" });
    expect(parseStudioPlan("website", response, true)).toEqual({ type: "question", question: "Kush është audienca?" });
    expect(parseStudioPlan("website", response, false)).toBeNull();
    expect(planSystem("website", true)).toContain("do not ask a second question");
  });
  it("keeps only safe web fields, limited section counts and a valid accent", () => {
    const value = { title: "Test", fake: ["private"], webSpec: {
      title: "Our project", summary: "One paragraph", accent: "url(https://example.test)",
      href: "javascript:x", script: "ignored()", sections: Array(15).fill({ heading: "A", body: "B", url: "blocked" }),
    } };
    const plan = parseStudioPlan("website", JSON.stringify(value), false);
    expect(plan).toMatchObject({ type: "draft", title: "Test", patch: { webSpec: {
      title: "Our project", accent: "#335577", sections: Array(8).fill({ eyebrow: "", heading: "A", body: "B", bullets: [] }), items: [],
    } } });
    expect(JSON.stringify(plan)).not.toMatch(/javascript|script|url\(/);
  });
  it("bounds editable numeric scene geometry and discards unsupported models", () => {
    expect(normalizeStudioPatch("model", { modelScene: { objects: [
      { shape: "box", name: "Shtëpi", position: [999, "1", -999], scale: [0, 100, 1], rotation: [40, 0, 0] },
      { shape: "remote-glb", url: "https://example.test" },
    ] } })).toEqual({ modelScene: { objects: [
      { shape: "box", name: "Shtëpi", color: "#335577", position: [20, 0, -20], scale: [0.05, 12, 1], rotation: [40, 0, 0] },
    ] } });
  });
  it("accepts search keywords, not provider-supplied media sources or a duration override", () => {
    expect(normalizeStudioPatch("video", { videoPlan: {
      title: "Tiranë", captions: ["Mirë se vini"], search: "Tirana https://example.test/video.mp4", duration: 10000, clips: ["ignored"],
    } })).toEqual({ videoPlan: { title: "Tiranë", captions: ["Mirë se vini"], search: "Tirana" } });
    expect(isStudioPlanKind("photo")).toBe(false);
  });
  it("rejects tool or prose output instead of retrying with another provider", () => {
    expect(parseStudioPlan("app", "Done, I published it.", true)).toBeNull();
    expect(parseStudioPlan("video", '{"tool":"publish"}', true)).toBeNull();
  });
  it("requests a professional conversion structure without allowing invented claims", () => {
    const prompt = planSystem("website", false, "Albanian");
    expect(prompt).toContain("senior UX writer and conversion designer");
    expect(prompt).toContain("fake testimonials");
    expect(prompt).toContain("primary CTA");
    expect(prompt).toContain("in Albanian");
  });
});
