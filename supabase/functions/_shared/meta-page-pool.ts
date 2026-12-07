// The Owners' list of Facebook Pages loaded from their Facebook logins, and
// giving each business its own Page. Only super_admin (the Owners) may use it.
// Served by instagram-oauth-callback (the project is at its function limit):
//   { action: "pool_list" }                                  -> pages (no tokens) + businesses
//   { action: "pool_assign", page_id, workspace_id | null }  -> give / take back a Page
import type { createClient } from "npm:@supabase/supabase-js@2.57.2";
import { facebookPageChannel, type PreparedPage, upsertSocialChannel } from "./social-channel.ts";

type Client = ReturnType<typeof createClient>;
export type PoolReply = { status: number; body: unknown };
const reply = (body: unknown, status = 200): PoolReply => ({ status, body });

type PoolRow = {
  page_id: string;
  page_name: string | null;
  page_category: string | null;
  facebook_user_id: string | null;
  facebook_user_name: string | null;
  instagram: PreparedPage["instagram"];
  token_encrypted: string;
  workspace_id: string | null;
  business_id: string | null;
  channel_id: string | null;
  updated_at: string;
};

export async function handlePagePool(
  sb: Client,
  user: { id: string },
  action: string,
  body: Record<string, unknown>,
): Promise<PoolReply> {
  const { data: isOwner } = await sb.rpc("has_role", { _user_id: user.id, _role: "super_admin" });
  if (!isOwner) return reply({ error: "Vetëm Owner-at mund t'i ndajnë faqet Facebook" }, 403);


  // Businesses an Owner may give a Page to: the workspaces of the Owners.
  const { data: ownerRows } = await sb.from("user_roles").select("user_id").eq("role", "super_admin");
  const ownerIds = (ownerRows ?? []).map((r: { user_id: string }) => r.user_id);
  const { data: workspaces, error: wsError } = await sb
    .from("workspaces")
    .select("id,name,business_profiles(id,business_name)")
    .in("owner_id", ownerIds)
    .order("name");
  if (wsError) throw wsError;
  const businesses = (workspaces ?? []).map((w: any) => ({
    workspace_id: w.id as string,
    name: (w.name as string) ?? "",
    business_id: (w.business_profiles?.[0]?.id as string | undefined) ?? null,
  }));

  if (action === "pool_list") {
    const { data: rows, error } = await sb
      .from("meta_page_pool")
      .select("page_id,page_name,page_category,facebook_user_name,instagram,workspace_id,updated_at")
      .order("facebook_user_name")
      .order("page_name");
    if (error) throw error;
    return reply({
      ok: true,
      businesses,
      pages: (rows ?? []).map((r: any) => ({
        page_id: r.page_id,
        name: r.page_name,
        category: r.page_category,
        facebook_user_name: r.facebook_user_name,
        instagram_username: r.instagram?.username ?? null,
        profile_picture_url: r.instagram?.profile_picture_url ?? null,
        workspace_id: r.workspace_id,
        updated_at: r.updated_at,
      })),
    });
  }

  if (action !== "pool_assign") return reply({ error: "Unknown action" }, 400);

  const pageId = String(body.page_id ?? "").trim();
  const workspaceId = body.workspace_id ? String(body.workspace_id) : null;
  if (!pageId) return reply({ error: "page_id is required" }, 400);

  const { data: row, error: rowError } = await sb.from("meta_page_pool").select("*").eq("page_id", pageId).maybeSingle();
  if (rowError) throw rowError;
  if (!row) return reply({ error: "Kjo faqe nuk është te lista; ngarkojeni përsëri nga Facebook" }, 404);
  const page = row as PoolRow;

  const target = workspaceId ? businesses.find((b) => b.workspace_id === workspaceId) : null;
  if (workspaceId && !target) return reply({ error: "Ky biznes nuk është i Owner-ave" }, 403);
  if (target && !target.business_id) return reply({ error: "Ky biznes s'ka profil biznesi" }, 400);

  // Taking the Page away from its previous business: that channel stops working.
  if (page.channel_id && page.workspace_id !== workspaceId) {
    const { error } = await sb.from("channels")
      .update({ connection_status: "disconnected", is_enabled: false, updated_at: new Date().toISOString() })
      .eq("id", page.channel_id);
    if (error) throw error;
  }

  let channelId: string | null = null;
  if (target) {
    channelId = await upsertSocialChannel(sb, {
      userId: user.id,
      workspaceId: target.workspace_id,
      businessId: target.business_id!,
      ...facebookPageChannel({
        id: page.page_id,
        name: page.page_name,
        category: page.page_category,
        token: page.token_encrypted,
        facebook_user_id: page.facebook_user_id,
        facebook_user_name: page.facebook_user_name,
        instagram: page.instagram,
      }),
    });
  }

  const { error: updateError } = await sb.from("meta_page_pool").update({
    workspace_id: target?.workspace_id ?? null,
    business_id: target?.business_id ?? null,
    channel_id: channelId,
    updated_at: new Date().toISOString(),
  }).eq("page_id", pageId);
  if (updateError) throw updateError;

  return reply({ ok: true, page_id: pageId, workspace_id: target?.workspace_id ?? null, channel_id: channelId });
}
