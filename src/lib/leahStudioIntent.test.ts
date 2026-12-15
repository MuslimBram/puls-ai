import { describe, expect, it } from "vitest";
import { detectMediaIntent, detectStudioEdit, detectStudioIntent } from "./leahIntent";
import { languageName, planSystem } from "../../supabase/functions/_shared/leah-studio-plan";

describe("page and app requests in LEAH chat", () => {
  it("turns 'make me a page / web app / app' into a Studio draft", () => {
    expect(detectStudioIntent("Me beje nje faqe te pare (kryesore). Per elif.re")).toBe("website");
    expect(detectStudioIntent("krijo një webapp për porositë")).toBe("webapp");
    expect(detectStudioIntent("bëj një aplikacion për klientët")).toBe("app");
  });
  it("leaves questions and media alone", () => {
    expect(detectStudioIntent("si të bëj një faqe interneti?")).toBeNull();
    expect(detectStudioIntent("shkruaj një tekst")).toBeNull();
    expect(detectMediaIntent("bëj një foto për faqen")).toBe("image");
  });
  it("recognises a revision", () => {
    expect(detectStudioEdit("shto një seksion për kurset")).toBe(true);
    expect(detectStudioEdit("si funksionon kjo?")).toBe(false);
  });
});

describe("planner language", () => {
  it("asks for the visitor's language and bans invented facts", () => {
    expect(languageName("sq-AL")).toBe("Albanian");
    expect(languageName("xx")).toBe("");
    const system = planSystem("website", false, "Albanian");
    expect(system).toContain("in Albanian");
    expect(system).toContain("Never invent");
    expect(planSystem("website", false)).toContain("Use the user's language");
  });
});
