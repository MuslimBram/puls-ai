import type { createClient } from "npm:@supabase/supabase-js@2.57.2";

type Client = ReturnType<typeof createClient>;

/** A Facebook Page Meta returned; its token is already encrypted for storage. */
export type PreparedPage = {
  id: string;
  name: string | null;
  category: string | null;
  token: string;
  facebook_user_id: string | null;
  // Name of the Facebook account that authorized; labels the channel.
  facebook_user_name?: string | null;
  instagram: { id: string; username: string | null; name: string | null; profile_picture_url: string | null } | null;
};

export type SocialChannelInput = {
  userId: string;
  workspaceId: string;
  businessId: string;
  channelType: "facebook" | "instagram";
  channelName: string;
  settings: Record<string, unknown>;
  credentials: Record<string, string>;
  providerMetadata: Record<string, unknown>;
  // Which settings key identifies this account (page_id / instagram_account_id).
  // A Page or account already connected for this business is refreshed; any
  // other one gets its own channel, so Pages from several Facebook accounts
  // and several businesses live side by side instead of replacing each other.
  matchKey: "page_id" | "instagram_account_id";
};

export async function upsertSocialChannel(sb: Client, input: SocialChannelInput): Promise<string> {
  const matchValue = String(input.settings[input.matchKey] ?? "");
  const { data: existing, error: findError } = await sb
    .from("channels")
    .select("id")
    .eq("workspace_id", input.workspaceId)
    .eq("business_id", input.businessId)
    .eq("channel_type", input.channelType)
    .eq(`settings->>${input.matchKey}`, matchValue)
    .limit(1)
    .maybeSingle();
  if (findError) throw findError;

  const common = {
    user_id: input.userId,
    workspace_id: input.workspaceId,
    business_id: input.businessId, // R111-C1: business_id is required
    channel_type: input.channelType,
    channel_name: input.channelName,
    connection_mode: "professional",
    account_type: "business",
    is_enabled: true,
    connection_status: "connected",
    last_error: null,
    settings: input.settings,
    credentials_encrypted: input.credentials,
    provider_metadata: input.providerMetadata,
    updated_at: new Date().toISOString(),
  };

  if ((existing as { id?: string } | null)?.id) {
    const id = (existing as { id: string }).id;
    const { error } = await sb.from("channels").update(common).eq("id", id).eq("workspace_id", input.workspaceId);
    if (error) throw error;
    return id;
  }

  const { data: created, error } = await sb.from("channels").insert(common).select("id").single();
  if (error || !created) throw error || new Error("Failed to create channel");
  return (created as { id: string }).id;
}

/**
 * Stores every Page of one Facebook login in meta_page_pool (server-only table).
 * A Page already given to a business keeps that business; its channel gets the
 * fresh token. Returns how many such channels were refreshed.
 */
export async function poolPages(sb: Client, userId: string, pages: PreparedPage[]): Promise<{ refreshed: number }> {
  if (pages.length === 0) return { refreshed: 0 };
  const now = new Date().toISOString();
  const { error } = await sb.from("meta_page_pool").upsert(pages.map((p) => ({
    page_id: p.id,
    page_name: p.name,
    page_category: p.category,
    facebook_user_id: p.facebook_user_id,
    facebook_user_name: p.facebook_user_name ?? null,
    instagram: p.instagram,
    token_encrypted: p.token,
    added_by: userId,
    updated_at: now,
  })), { onConflict: "page_id" });
  if (error) throw error;

  const { data: assigned, error: assignedError } = await sb
    .from("meta_page_pool")
    .select("page_id,workspace_id,business_id")
    .in("page_id", pages.map((p) => p.id))
    .not("workspace_id", "is", null);
  if (assignedError) throw assignedError;

  let refreshed = 0;
  for (const row of (assigned ?? []) as Array<{ page_id: string; workspace_id: string; business_id: string }>) {
    const page = pages.find((p) => p.id === row.page_id);
    if (!page || !row.business_id) continue;
    const channelId = await upsertSocialChannel(sb, {
      userId, workspaceId: row.workspace_id, businessId: row.business_id, ...facebookPageChannel(page),
    });
    await sb.from("meta_page_pool").update({ channel_id: channelId }).eq("page_id", row.page_id);
    refreshed += 1;
  }
  return { refreshed };
}

/** Channel fields for one Facebook Page (and the Instagram account linked to it). */
export function facebookPageChannel(page: PreparedPage) {
  return {
    channelType: "facebook" as const,
    channelName: page.facebook_user_name
      ? `${page.name || "Facebook"} · ${page.facebook_user_name}`
      : (page.name || "Facebook"),
    matchKey: "page_id" as const,
    settings: {
      page_id: page.id,
      instagram_account_id: page.instagram?.id ?? null,
    },
    credentials: { page_access_token: page.token },
    providerMetadata: {
      page_name: page.name,
      page_category: page.category,
      instagram_username: page.instagram?.username ?? null,
      oauth_provider: "facebook",
      facebook_user_id: page.facebook_user_id,
      facebook_user_name: page.facebook_user_name ?? null,
    },
  };
}
