import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { toast } from "sonner";
import { trNow } from "@/lib/uiSq";

/** "Ku dhe kur" që AI Scanner i bashkëngjit një postimi të sugjeruar. */
export interface PostPlacement {
  platform: string | null;
  recommended_at: string | null;
  time_basis: "posting_schedules" | "audience_activity_channel" | "audience_activity_all" | "no_data" | string | null;
  time_sample_size: number | null;
  caption: string | null;
  hashtags: string[];
  content_type: string | null;
  evidenceCount: number;
}

export interface ScannerRun {
  id: string;
  workspace_id: string;
  plan_key: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  sources_scanned: number;
  competitors_scanned: number;
  messages_analyzed: number;
  suggestions_created: number;
  findings: {
    offers?: Array<{ title: string; summary: string; evidence: unknown[] }>;
    audience_demand?: Array<{ topic: string; summary: string; mentions?: number; evidence: unknown[] }>;
    competitor_moves?: Array<{ competitor: string; summary: string; evidence: unknown[] }>;
    notes?: string[];
  };
}

const KNOWN_CONTENT_TYPES = ["promotional", "educational", "engagement", "seasonal", "testimonial"];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readPlacement(action: { action_type?: string; action_payload?: any } | null | undefined): PostPlacement | null {
  if (!action || action.action_type !== "suggest_post") return null;
  const p = action.action_payload ?? {};
  if (!("platform" in p) && !("recommended_at" in p)) return null; // sugjerim i vjetër pa "ku/kur"
  return {
    platform: p.platform ?? null,
    recommended_at: p.recommended_at ?? null,
    time_basis: p.time_basis ?? null,
    time_sample_size: typeof p.time_sample_size === "number" ? p.time_sample_size : null,
    caption: p.caption ?? null,
    hashtags: Array.isArray(p.hashtags) ? p.hashtags : [],
    content_type: p.content_type ?? null,
    evidenceCount: Array.isArray(p.evidence) ? p.evidence.length : 0,
  };
}

/** Shpjegimi i orarit për përdoruesin: nga vjen ora e rekomanduar. */
export function timeBasisLabel(basis: string | null | undefined, sample?: number | null): string {
  switch (basis) {
    case "posting_schedules":
      return trNow("Based on measured engagement of your past posts");
    case "audience_activity_channel":
      return `${trNow("When your audience writes on this channel")} (${sample ?? 0} ${trNow("messages")})`;
    case "audience_activity_all":
      return `${trNow("When your audience writes across channels")} (${sample ?? 0} ${trNow("messages")})`;
    default:
      return trNow("Not enough data yet to recommend a time");
  }
}

export const useAIScannerRuns = () => {
  const { user } = useAuth();
  const { workspace } = useWorkspace();
  return useQuery({
    queryKey: ["ai-scanner-runs", workspace?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        // tabela e re; tipet e gjeneruara rifreskohen pas migrimit
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .from("ai_scanner_runs" as any)
        .select("*")
        .eq("workspace_id", workspace!.id)
        .order("started_at", { ascending: false })
        .limit(5);
      if (error) throw error;
      return (data ?? []) as unknown as ScannerRun[];
    },
    enabled: !!user && !!workspace?.id,
  });
};

export const useScannerPostSuggestions = () => {
  const { user } = useAuth();
  const { workspace } = useWorkspace();
  return useQuery({
    queryKey: ["ai-suggested-actions", workspace?.id, "scanner-posts"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ai_suggested_actions")
        .select("*")
        .eq("action_type", "suggest_post")
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      return (data ?? []).filter((a) => !workspace?.id || !a.workspace_id || a.workspace_id === workspace.id);
    },
    enabled: !!user,
  });
};

/** Kthen një sugjerim në draft në kalendar, me platformën dhe orën e rekomanduar. Nuk publikon asgjë. */
export const useAddSuggestionToCalendar = () => {
  const { user } = useAuth();
  const { workspace } = useWorkspace();
  const qc = useQueryClient();
  return useMutation({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mutationFn: async (action: any) => {
      const placement = readPlacement(action);
      const contentType = placement?.content_type && KNOWN_CONTENT_TYPES.includes(placement.content_type)
        ? placement.content_type
        : "promotional";
      const { error: insertError } = await supabase.from("content_posts").insert({
        user_id: user!.id,
        workspace_id: action.workspace_id ?? workspace?.id ?? null,
        title: action.title,
        caption: placement?.caption || action.description || "",
        hashtags: placement?.hashtags ?? [],
        target_networks: placement?.platform ? [placement.platform] : [],
        content_type: contentType,
        status: "draft",
        scheduled_at: placement?.recommended_at ?? null,
        ai_generated: true,
      });
      if (insertError) throw insertError;
      const { error: updError } = await supabase
        .from("ai_suggested_actions")
        .update({ status: "executed", executed_at: new Date().toISOString() })
        .eq("id", action.id);
      if (updError) throw updError;
    },
    onSuccess: () => {
      toast.success(trNow("Added to the calendar as a draft"));
      qc.invalidateQueries({ queryKey: ["ai-suggested-actions"] });
      qc.invalidateQueries({ queryKey: ["content-posts"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
};
