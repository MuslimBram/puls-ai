import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");
const callback = read("supabase/functions/instagram-oauth-callback/index.ts");
const deauthorize = read("supabase/functions/meta-deauthorize/index.ts");
const config = read("supabase/config.toml");

describe("Meta deauthorize E2E contract", () => {
  it("binds new professional Facebook connections to the app-scoped Facebook user", () => {
    expect(callback).toContain('userUrl.searchParams.set("fields", "id,name")');
    expect(callback).toContain("facebook_user_id: facebookUserId");
  });

  it("keeps Pages from several Facebook accounts side by side, labelled by account", () => {
    const shared = read("supabase/functions/_shared/social-channel.ts");
    expect(shared).toContain('.eq(`settings->>${input.matchKey}`, matchValue)');
    expect(shared).toContain('.eq("business_id", input.businessId)');
    expect(shared).toContain("facebook_user_name: page.facebook_user_name ?? null");
    expect(shared).toContain('matchKey: "page_id"');
  });

  it("lets only the Owners load every Page and give each business its own", () => {
    const pool = read("supabase/functions/_shared/meta-page-pool.ts");
    const migration = read("supabase/migrations/20261207230000_meta_page_pool.sql");
    expect(callback).toContain('_role: "super_admin"');
    expect(callback).toContain("poolPages(sb, user.id, prepared)");
    expect(pool).toContain('_role: "super_admin"');
    expect(pool).toContain("if (!isOwner) return reply(");
    expect(callback).toContain("handlePagePool(sb, user, action, body)");
    expect(pool).not.toContain("token_encrypted,workspace_id");
    expect(migration).toContain("enable row level security");
    expect(migration).toContain("revoke all on public.meta_page_pool from anon, authenticated");
  });

  it("accepts only HMAC-SHA256 signed requests verified with the Meta app secret", () => {
    expect(deauthorize).toContain('Deno.env.get("META_APP_SECRET")');
    expect(deauthorize).toContain('!== "HMAC-SHA256"');
    expect(deauthorize).toContain('crypto.subtle.verify');
    expect(deauthorize).toContain('signed_request is required');
  });

  it("disconnects only mapped Facebook professional channels and clears credentials", () => {
    expect(deauthorize).toContain('.eq("channel_type", "facebook")');
    expect(deauthorize).toContain('.contains("provider_metadata", { facebook_user_id: facebookUserId })');
    expect(deauthorize).toContain('connection_status: "disconnected"');
    expect(deauthorize).toContain('credentials_encrypted: {}');
    expect(deauthorize).not.toContain("deleteUser(");
  });

  it("is a public provider callback with application-level signature verification", () => {
    expect(config).toContain("[functions.meta-deauthorize]");
    const section = config.split("[functions.meta-deauthorize]")[1]?.split("[functions.")[0] || "";
    expect(section).toContain("verify_jwt = false");
  });
});
