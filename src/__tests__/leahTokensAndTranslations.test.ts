import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { UI_SQ } from "@/lib/uiSq";
import { monthFromSummary } from "@/lib/leahTokens";

const FILES = [
  "src/components/leah/LeahSidebar.tsx",
  "src/components/leah/LeahWorkPanel.tsx",
  "src/components/leah/LeahTokensPopup.tsx",
  "src/components/leah/LeahThreadList.tsx",
  "src/components/leah/LeahAnnotator.tsx",
  "src/components/leah/LeahBillingCard.tsx",
  "src/components/leah/LeahChatNavigator.tsx",
  "src/components/leah/LeahSelectionBar.tsx",
  "src/pages/LeahChatRuntime.tsx",
  "src/pages/LeahStudio.tsx",
  "src/components/leah/studio/WebStudioPanel.tsx",
  "src/components/leah/studio/StudioBriefTools.tsx",
  "src/components/leah/studio/StudioProjectList.tsx",
  "src/components/leah/studio/HtmlStudioPanel.tsx",
  "src/components/leah/studio/WebStudioView.tsx",
  "src/components/leah/studio/ModelStudioPanel.tsx",
  "src/components/leah/studio/StudioAssetSearch.tsx",
  "src/components/leah/studio/VideoStudioPanel.tsx",
  "src/components/leah/studio/PhotoStudioPanel.tsx",
  "src/components/leah/studio/studioProjects.ts",
];

describe("LEAH side panels speak both languages", () => {
  it("has an Albanian entry for every English label the new panels show", () => {
    const missing: string[] = [];
    for (const file of FILES) {
      const source = readFileSync(file, "utf8");
      for (const m of source.matchAll(/tr\("([^"]+)"\)/g)) if (!UI_SQ[m[1]]) missing.push(`${file}: ${m[1]}`);
      for (const m of source.matchAll(/label: "([^"]+)"/g)) if (!UI_SQ[m[1]]) missing.push(`${file}: ${m[1]}`);
    }
    expect(missing).toEqual([]);
  });
});

describe("LEAH has no text fixed in one language", () => {
  it("keeps Albanian out of the source, so the English page stays English", () => {
    const found: string[] = [];
    for (const file of FILES) {
      const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((line) => !/^\s*(\/\/|\{?\/\*)/.test(line));
      code.forEach((line, i) => { if (/[ëçËÇ]/.test(line.replace(/\/\/ .*$/, ""))) found.push(`${file}:${i + 1}: ${line.trim().slice(0, 80)}`); });
    }
    expect(found).toEqual([]);
  });
});

describe("monthly token figures", () => {
  it("adds managed and own-key tokens and keeps the allowance", () => {
    expect(monthFromSummary({ managed_tokens: 1200, byok_tokens: 300, included_monthly_tokens: 5000 })).toEqual({ used: 1500, included: 5000 });
  });
  it("returns null without a summary and no allowance when the plan has none", () => {
    expect(monthFromSummary(null)).toBeNull();
    expect(monthFromSummary({ managed_tokens: 10 })).toEqual({ used: 10, included: null });
  });
});
