// src/hooks/useAdsSpend.ts
// ============================================================
// Merr të dhënat më të fundit të Meta + Google Ads për biznesin aktiv
// nga meta_ads_cache / google_ads_cache. Sync-u dërgon workspace_id,
// sepse funksionet sync-meta-ads / sync-google-ads e kërkojnë.
// ============================================================

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { toast } from "@/hooks/use-toast";
import { trNow } from "@/lib/uiSq";

export interface AdsMetrics {
  spend: number;
  impressions: number;
  clicks: number;
  leads_or_conversions: number;
  cost_per_result: number;
  ctr: number;
  date_start: string;
  date_stop: string;
  synced_at: string;
}

export const useMetaAds = () => {
  const { workspace } = useWorkspace();
  return useQuery({
    queryKey: ["meta-ads-latest", workspace?.id],
    enabled: !!workspace?.id,
    queryFn: async (): Promise<AdsMetrics | null> => {
      const { data, error } = await supabase
        .from("meta_ads_cache")
        .select("*")
        .eq("workspace_id", workspace!.id)
        .order("synced_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        spend: Number(data.spend ?? 0),
        impressions: Number(data.impressions ?? 0),
        clicks: Number(data.clicks ?? 0),
        leads_or_conversions: Number(data.leads_count ?? 0),
        cost_per_result: Number(data.cost_per_lead ?? 0),
        ctr: Number(data.ctr ?? 0),
        date_start: data.date_start,
        date_stop: data.date_stop,
        synced_at: data.synced_at,
      };
    },
  });
};

export const useGoogleAds = () => {
  const { workspace } = useWorkspace();
  return useQuery({
    queryKey: ["google-ads-latest", workspace?.id],
    enabled: !!workspace?.id,
    queryFn: async (): Promise<AdsMetrics | null> => {
      const { data, error } = await supabase
        .from("google_ads_cache" as never)
        .select("*")
        .eq("workspace_id", workspace!.id)
        .order("synced_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const d = data as Record<string, unknown>;
      return {
        spend: Number(d.spend ?? 0),
        impressions: Number(d.impressions ?? 0),
        clicks: Number(d.clicks ?? 0),
        leads_or_conversions: Number(d.conversions ?? 0),
        cost_per_result: Number(d.cost_per_conv ?? 0),
        ctr: Number(d.ctr ?? 0),
        date_start: d.date_start as string,
        date_stop: d.date_stop as string,
        synced_at: d.synced_at as string,
      };
    },
  });
};

type SyncVars = "meta" | "google" | { provider: "meta" | "google"; silent?: boolean };

export const useSyncAds = () => {
  const qc = useQueryClient();
  const { workspace } = useWorkspace();
  return useMutation({
    mutationFn: async (vars: SyncVars) => {
      const provider = typeof vars === "string" ? vars : vars.provider;
      if (!workspace?.id) throw new Error("No workspace selected");
      const fn = provider === "meta" ? "sync-meta-ads" : "sync-google-ads";
      const { data, error } = await supabase.functions.invoke(fn, { body: { workspace_id: workspace.id } });
      if (error) throw error;
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      return data;
    },
    onSuccess: (_d, vars) => {
      const provider = typeof vars === "string" ? vars : vars.provider;
      const silent = typeof vars !== "string" && vars.silent;
      if (!silent) {
        toast({
          title: trNow("Ads synced"),
          description: `${provider === "meta" ? "Meta" : "Google"} Ads ${trNow("updated.")}`,
        });
      }
      qc.invalidateQueries({ queryKey: [`${provider === "meta" ? "meta" : "google"}-ads-latest`] });
    },
    onError: (err: Error, vars) => {
      if (typeof vars !== "string" && vars.silent) return;
      toast({
        title: trNow("Sync failed"),
        description: /not (configured|connected)/i.test(err.message)
          ? trNow("Connect the ad account in Connections first.")
          : err.message,
        variant: "destructive",
      });
    },
  });
};
