import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Facebook, Instagram, Loader2, RefreshCw } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useRolePermissions } from "@/hooks/useRolePermissions";
import { toast } from "sonner";

type PoolPage = {
  page_id: string;
  name: string | null;
  category: string | null;
  facebook_user_name: string | null;
  instagram_username: string | null;
  profile_picture_url: string | null;
  workspace_id: string | null;
};

type Business = { workspace_id: string; name: string; business_id: string | null };

/** The server's own message for a failed call, instead of "non-2xx status code". */
async function errorText(fnError: unknown, data: any): Promise<string> {
  if (data?.error) return String(data.error);
  const ctx = (fnError as { context?: Response })?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const body = await ctx.clone().json();
      if (body?.error) return String(body.error);
    } catch { /* not JSON */ }
  }
  return (fnError as Error)?.message || "Gabim";
}

/**
 * The Owners' screen: every Facebook Page loaded from their Facebook logins,
 * grouped by the account it came from, and which business each one belongs to.
 */
const FaqetFacebook = () => {
  const [searchParams] = useSearchParams();
  const { workspace } = useWorkspace();
  const { isSuperAdmin } = useRolePermissions();
  const [pages, setPages] = useState<PoolPage[]>([]);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.functions.invoke("instagram-oauth-callback", { body: { action: "pool_list" } });
    if (error || data?.error) {
      toast.error(await errorText(error, data));
    } else {
      setPages(data.pages ?? []);
      setBusinesses(data.businesses ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => { if (isSuperAdmin) load(); else setLoading(false); }, [isSuperAdmin, load]);

  useEffect(() => {
    const n = searchParams.get("ngarkuar");
    if (n) toast.success(`U ngarkuan ${n} faqe nga Facebook. Tani caktojini sipas biznesit.`);
  }, [searchParams]);

  const assign = async (pageId: string, workspaceId: string) => {
    setSaving(pageId);
    const { data, error } = await supabase.functions.invoke("instagram-oauth-callback", {
      body: { action: "pool_assign", page_id: pageId, workspace_id: workspaceId || null },
    });
    if (error || data?.error) {
      toast.error(await errorText(error, data));
    } else {
      setPages((prev) => prev.map((p) => (p.page_id === pageId ? { ...p, workspace_id: workspaceId || null } : p)));
      const b = businesses.find((x) => x.workspace_id === workspaceId);
      toast.success(b ? `Faqja iu dha biznesit ${b.name}` : "Faqja u hoq nga biznesi");
    }
    setSaving(null);
  };

  // Load Pages from (another) Facebook account: the login Meta shows decides which.
  const loadFromFacebook = async () => {
    if (!workspace?.id) return;
    setStarting(true);
    const current = businesses.find((b) => b.workspace_id === workspace.id && b.business_id) ?? businesses.find((b) => b.business_id);
    if (!current?.business_id) {
      toast.error("Lista e bizneseve s'është ngarkuar ende; provoni përsëri pas pak.");
      setStarting(false);
      return;
    }
    const { data, error } = await supabase.functions.invoke("instagram-oauth-start", {
      body: {
        channel_type: "facebook",
        redirect_uri: `${window.location.origin}/oauth/callback`,
        workspace_id: current.workspace_id,
        business_id: current.business_id,
      },
    });
    if (error || !data?.url) {
      toast.error(await errorText(error, data));
      setStarting(false);
      return;
    }
    window.location.href = data.url;
  };

  const groups = useMemo(() => {
    const map = new Map<string, PoolPage[]>();
    for (const p of pages) {
      const key = p.facebook_user_name || "Llogari pa emër";
      map.set(key, [...(map.get(key) ?? []), p]);
    }
    return [...map.entries()];
  }, [pages]);

  const assignedCount = pages.filter((p) => p.workspace_id).length;

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold">
              <Facebook className="h-6 w-6 text-[#1877F2]" /> Faqet Facebook
            </h1>
            <p className="text-sm text-muted-foreground">
              Të gjitha faqet nga llogaritë tuaja Facebook. Çdo biznesi i jepni faqen e vet; Instagram-i i faqes shkon bashkë me të.
            </p>
          </div>
          {isSuperAdmin && (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={load} disabled={loading}>
                <RefreshCw className="mr-2 h-4 w-4" /> Rifresko
              </Button>
              <Button size="sm" onClick={loadFromFacebook} disabled={starting || loading || businesses.length === 0}>
                {starting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Facebook className="mr-2 h-4 w-4" />}
                Ngarko faqe nga Facebook
              </Button>
            </div>
          )}
        </div>

        {!isSuperAdmin && !loading && (
          <Card><CardContent className="p-6 text-sm text-muted-foreground">Këtë faqe e përdorin vetëm Owner-at.</CardContent></Card>
        )}

        {isSuperAdmin && loading && (
          <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        )}

        {isSuperAdmin && !loading && pages.length === 0 && (
          <Card>
            <CardContent className="space-y-2 p-6 text-sm text-muted-foreground">
              <p>Ende s'ka faqe. Shtypni “Ngarko faqe nga Facebook” dhe hyni me llogarinë ku janë faqet.</p>
              <p>Për llogarinë e dytë, përsëriteni: te Facebook zgjidhni “Not you?” / ndërroni llogarinë. Faqet e ngarkuara më parë mbeten.</p>
            </CardContent>
          </Card>
        )}

        {isSuperAdmin && !loading && pages.length > 0 && (
          <p className="text-sm text-muted-foreground">{pages.length} faqe · {assignedCount} të caktuara · {pages.length - assignedCount} pa biznes</p>
        )}

        {isSuperAdmin && !loading && groups.map(([account, list]) => (
          <Card key={account}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Llogaria Facebook: {account} <span className="font-normal text-muted-foreground">({list.length} faqe)</span></CardTitle>
            </CardHeader>
            <CardContent className="divide-y p-0">
              {list.map((p) => (
                <div key={p.page_id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  {p.profile_picture_url
                    ? <img src={p.profile_picture_url} alt="" className="h-9 w-9 rounded-full object-cover" />
                    : <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1877F2]/10 font-semibold text-[#1877F2]">{(p.name ?? "?").charAt(0)}</div>}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{p.name ?? p.page_id}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {p.category ?? "Faqe"}
                      {p.instagram_username
                        ? <> · <Instagram className="inline h-3 w-3" /> @{p.instagram_username}</>
                        : " · pa Instagram biznesi"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {saving === p.page_id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                    <select
                      aria-label={`Biznesi për ${p.name ?? p.page_id}`}
                      className="h-9 rounded-md border bg-background px-2 text-sm"
                      value={p.workspace_id ?? ""}
                      disabled={saving === p.page_id}
                      onChange={(e) => assign(p.page_id, e.target.value)}
                    >
                      <option value="">— pa biznes —</option>
                      {businesses.map((b) => (
                        <option key={b.workspace_id} value={b.workspace_id} disabled={!b.business_id}>{b.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </DashboardLayout>
  );
};

export default FaqetFacebook;
