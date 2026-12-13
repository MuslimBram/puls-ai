import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

describe("social sign-in providers that do not work are hidden", () => {
  it("only Google is enabled until Apple and consumer Facebook Login are configured", () => {
    const src = read("src/integrations/auth/oauth.ts");
    expect(src).toMatch(/ENABLED_SOCIAL_PROVIDERS[^=]*=\s*\{\s*google: true,\s*facebook: false,\s*apple: false,\s*\}/);
    expect(src).toContain("return ENABLED_SOCIAL_PROVIDERS[provider] === true;");
  });

  it("Login renders the Facebook and Apple buttons only behind the flag", () => {
    const src = read("src/pages/Login.tsx");
    expect(src).toMatch(/isSocialProviderEnabled\("facebook"\) && \(\s*<Button[\s\S]*?signInWithOAuth\("facebook"/);
    expect(src).toMatch(/isSocialProviderEnabled\("apple"\) && \(\s*<Button[\s\S]*?signInWithOAuth\("apple"/);
  });

  it("Register hides the Facebook and Apple method cards and buttons behind the flag", () => {
    const src = read("src/pages/Register.tsx");
    expect(src).toContain('value === "ai" || value === "email" || isSocialProviderEnabled(value)');
    expect(src).toMatch(/isSocialProviderEnabled\("facebook"\) && \(\s*<Button[\s\S]*?handleSocialRegister\("facebook"\)/);
    expect(src).toMatch(/isSocialProviderEnabled\("apple"\) && \(\s*<Button[\s\S]*?handleSocialRegister\("apple"\)/);
  });
});
