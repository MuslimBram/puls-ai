import { describe, expect, it } from "vitest";
import { isE164, normalizePhoneNumber } from "../phoneNumber";

describe("normalizePhoneNumber", () => {
  it("keeps numbers that already have a plus and strips separators", () => {
    expect(normalizePhoneNumber("+355 69 722-1224")).toBe("+355697221224");
    expect(normalizePhoneNumber("+1 (626) 323-9449")).toBe("+16263239449");
  });

  it("turns 00 into a plus", () => {
    expect(normalizePhoneNumber("00355697221224")).toBe("+355697221224");
  });

  it("adds the default country code to a national number with a leading 0", () => {
    expect(normalizePhoneNumber("069 722 1224")).toBe("+355697221224");
    expect(normalizePhoneNumber("069 722 1224", "39")).toBe("+39697221224");
  });

  it("does not guess when there is no plus, 00 or leading 0", () => {
    expect(normalizePhoneNumber("697221224")).toBe("697221224");
    expect(isE164(normalizePhoneNumber("697221224"))).toBe(false);
  });

  it("returns an empty string for empty or non-numeric input", () => {
    expect(normalizePhoneNumber("")).toBe("");
    expect(normalizePhoneNumber("abc")).toBe("");
  });
});

describe("isE164", () => {
  it("accepts valid numbers and rejects invalid ones", () => {
    expect(isE164("+355697221224")).toBe(true);
    expect(isE164("+0123456789")).toBe(false);
    expect(isE164("355697221224")).toBe(false);
    expect(isE164("+12345")).toBe(false);
  });
});
