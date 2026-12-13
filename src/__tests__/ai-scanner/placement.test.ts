import { describe, it, expect } from "vitest";
import {
  activitySlots,
  isNearDuplicateTitle,
  titleTokens,
  busiestPlatform,
  nextOccurrence,
  recommendSlot,
  redactPersonalData,
  type AudienceMessage,
} from "../../../supabase/functions/_shared/ai-scanner";

// E mërkurë 2026-12-09 10:00 UTC
const NOW = new Date(Date.UTC(2026, 11, 9, 10, 0, 0));

const msg = (id: string, channel: string, iso: string): AudienceMessage => ({ id, channel_type: channel, text: "pyetje", at: iso });

// 6 mesazhe në Telegram të enjteve në 18:00 UTC, 2 në WhatsApp të hënave në 09:00
const MESSAGES: AudienceMessage[] = [
  ...Array.from({ length: 6 }, (_, i) => msg(`t${i}`, "telegram", `2026-11-${String(5 + 7 * (i % 3)).padStart(2, "0")}T18:1${i}:00Z`)),
  msg("w1", "whatsapp", "2026-11-30T09:05:00Z"),
  msg("w2", "whatsapp", "2026-11-23T09:30:00Z"),
];

describe("AI Scanner – ku dhe kur", () => {
  it("numëron aktivitetin real sipas ditës dhe orës (UTC)", () => {
    const { slots, sample } = activitySlots(MESSAGES, "telegram");
    expect(sample).toBe(6);
    expect(slots[0]).toMatchObject({ dow: 4, hour: 18, weight: 6 }); // e enjte
  });

  it("e vendos postimin në orën kur audienca e kanalit është aktive", () => {
    const rec = recommendSlot({ platform: "telegram", schedules: new Map(), messages: MESSAGES, now: NOW, taken: new Set() });
    expect(rec.basis).toBe("audience_activity_channel");
    expect(rec.recommended_at).toBe("2026-12-10T18:00:00.000Z");
  });

  it("pa të dhëna nuk shpik orë", () => {
    const rec = recommendSlot({ platform: "instagram", schedules: new Map(), messages: [], now: NOW, taken: new Set() });
    expect(rec).toEqual({ recommended_at: null, basis: "no_data", sample_size: 0, slot: null });
  });

  it("përdor të gjitha kanalet kur kanali vetë ka pak mesazhe", () => {
    const rec = recommendSlot({ platform: "facebook", schedules: new Map(), messages: MESSAGES, now: NOW, taken: new Set() });
    expect(rec.basis).toBe("audience_activity_all");
  });

  it("engagement-i i matur ka përparësi mbi aktivitetin", () => {
    const schedules = new Map([["telegram", [{ dow: 1, hour: 8, weight: 9.5 }]]]);
    const rec = recommendSlot({ platform: "telegram", schedules, messages: MESSAGES, now: NOW, taken: new Set() });
    expect(rec.basis).toBe("posting_schedules");
    expect(rec.recommended_at).toBe("2026-12-14T08:00:00.000Z");
  });

  it("dy sugjerime nuk bien në të njëjtën orë", () => {
    const taken = new Set<string>();
    const a = recommendSlot({ platform: "telegram", schedules: new Map(), messages: MESSAGES, now: NOW, taken });
    const b = recommendSlot({ platform: "telegram", schedules: new Map(), messages: MESSAGES, now: NOW, taken });
    expect(a.recommended_at).not.toBe(b.recommended_at);
  });

  it("ora e ardhshme është të paktën 2 orë larg", () => {
    const d = nextOccurrence({ dow: 3, hour: 11 }, NOW); // e mërkurë 11:00, vetëm 1 orë larg
    expect(d.toISOString()).toBe("2026-12-16T11:00:00.000Z");
  });

  it("zgjedh kanalin më aktiv kur modeli propozon një të palidhur", () => {
    expect(busiestPlatform(["whatsapp", "telegram"], MESSAGES)).toBe("telegram");
    expect(busiestPlatform([], MESSAGES)).toBeNull();
  });

  it("heq email-et dhe numrat e telefonit", () => {
    expect(redactPersonalData("Më shkruani te ana@test.al ose +355 69 123 4567")).toBe("Më shkruani te [email] ose [telefon]");
  });
});

describe("AI Scanner – sugjerime të dyfishta", () => {
  it("njeh tituj pothuajse të njëjtë nga e njëjta bazë", () => {
    expect(isNearDuplicateTitle("Boost Sales with AI‑Powered CRM Integration", "Boost Your Sales with AI‑Powered CRM")).toBe(true);
    expect(
      isNearDuplicateTitle(
        "Discover Unified Inbox for Seamless Customer Conversations",
        "Discover the Unified Inbox for Seamless Customer Conversations",
      ),
    ).toBe(true);
  });

  it("nuk i ngatërron temat e ndryshme", () => {
    expect(isNearDuplicateTitle("Unified Inbox Demo", "Gain Real‑Time Business Insights")).toBe(false);
    expect(isNearDuplicateTitle("Automate Follow‑Ups & Save Time", "Boost Sales with AI‑Powered CRM")).toBe(false);
  });

  it("injoron shenjat, shkronjat e mëdha dhe theksat", () => {
    expect(titleTokens("Ofertë: Çmime të Reja!")).toEqual(new Set(["oferte", "cmime", "reja"]));
  });
});
