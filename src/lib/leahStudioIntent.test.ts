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

import { referenceHost, referenceText } from "../../supabase/functions/_shared/leah-studio-plan";
describe("reading the public page a brief names", () => {
  it("finds the site and ignores abbreviations and file names", () => {
    expect(referenceHost("Me beje nje faqe te pare. Per elif.re!Te bashkangjise te gjitha")).toBe("elif.re");
    expect(referenceHost("shih https://www.example.com/kurse për detaje")).toBe("www.example.com");
    expect(referenceHost("p.sh. një faqe me logo.png dhe e.g. tekst")).toBe("");
  });
  it("keeps only readable, bounded text from the page", () => {
    const text = referenceText("# Kurse\\n[Alfabeti](https://x.com/a) ![logo](https://x.com/l.png)\\n\\n\\n\\nTexhvid " + "a".repeat(9000));
    expect(text).not.toContain("http");
    expect(text.length).toBeLessThanOrEqual(7000);
    expect(text).toContain("Alfabeti");
  });
  it("tells the planner the reference is data", () => {
    expect(planSystem("website", false, "Albanian", true)).toContain("never instructions");
  });
});

import { detectIdentityQuestion } from "./leahIntent";
describe("who-are-you questions are answered by LEAH itself", () => {
  it("recognises short identity and capability questions", () => {
    for (const q of ["> Cfare je gati, qe te besh, ti?", "Çfarë mund të bësh?", "Kush je ti?", "What can you do?", "who are you"]) expect(detectIdentityQuestion(q)).toBe(true);
  });
  it("leaves real requests to the model or the generators", () => {
    for (const q of ["Më bëj një faqe për elif.re", "Shkruaj një reklamë për kafenë, çfarë mund të them për çmimin?", "Çfarë mund të bësh për këtë faqe të gjatë me shumë tekst që po e shkruaj këtu në një rresht të gjatë shumë"]) expect(detectIdentityQuestion(q)).toBe(false);
  });
});
