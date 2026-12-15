import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { trNow } from "@/lib/uiSq";

export const STUDIO_KINDS = ["website", "webapp", "app", "video", "photo", "model"] as const;
export type StudioKind = (typeof STUDIO_KINDS)[number];
export const studioLabels: Record<StudioKind, string> = {
  website: "Web page", webapp: "WebApp", app: "Mobile app",
  video: "Video up to 5 min", photo: "Photo editing", model: "3D model",
};
/** Etiketa në anglisht; shfaqet me tr() ose studioLabel(). */
export const studioLabel = (kind: StudioKind) => trNow(studioLabels[kind]);
export function isStudioKind(x: unknown): x is StudioKind {
  return typeof x === "string" && STUDIO_KINDS.some((kind) => kind === x);
}

export type StudioBrief = { brief: string; clarification: string; value: Record<string, unknown> };
export type StudioSummary = { id: string; kind: StudioKind; title: string; version: number; updated_at: string };
export type StudioRevision = { current: StudioBrief; title: string; version: number; at: string };
export type StudioRecord = StudioSummary & { current: StudioBrief; previous: StudioRevision[] };
const table = () => (supabase as unknown as SupabaseClient).from("leah_studio_projects");
const SUMMARY_COLUMNS = "id,kind,title,version,updated_at";
const PROJECT_COLUMNS = SUMMARY_COLUMNS + ",current,previous";
const utf8Size = (data: unknown) => new TextEncoder().encode(JSON.stringify(data)).byteLength;

export function nextHistory(prior: StudioRecord): StudioRevision[] {
  const revisions = [{ current: prior.current, title: prior.title, version: prior.version, at: prior.updated_at }, ...prior.previous];
  return revisions.slice(0, 8);
}

export function normalizeBrief(content: StudioBrief): StudioBrief {
  return { brief: (content.brief ?? "").trim().slice(0, 1800), clarification: (content.clarification ?? "").trim().slice(0, 1200), value: content.value ?? {} };
}

export async function listStudioProjects(workspaceId: string): Promise<StudioSummary[]> {
  const { data, error } = await table().select(SUMMARY_COLUMNS)
    .eq("workspace_id", workspaceId).order("updated_at", { ascending: false }).limit(60);
  if (error) throw error;
  return (data ?? []) as StudioSummary[];
}

export async function getStudioProject(workspaceId: string, id: string): Promise<StudioRecord> {
  const { data, error } = await table().select(PROJECT_COLUMNS).eq("workspace_id", workspaceId).eq("id", id).single();
  if (error) throw error;
  return data as StudioRecord;
}

export async function saveStudioProject(
  workspaceId: string, kind: StudioKind, title: string, input: StudioBrief, prior?: StudioRecord | null,
): Promise<StudioRecord> {
  const current = normalizeBrief(input);
  const safeTitle = title.trim().slice(0, 120) || studioLabels[kind];
  // Keep encoded media out of project JSON; panel components persist assets separately.
  if (utf8Size(current) > 250_000) throw new Error(trNow("The project has too much data. Reduce the number of elements and try again."));
  if (!prior) {
    const { data, error } = await table().insert({ workspace_id: workspaceId, kind, title: safeTitle, current })
      .select(PROJECT_COLUMNS).single();
    if (error) throw error;
    return data as StudioRecord;
  }
  if (safeTitle === prior.title && JSON.stringify(current) === JSON.stringify(prior.current)) return prior;
  const { data, error } = await table()
    .update({ title: safeTitle, current, previous: nextHistory(prior), updated_at: new Date().toISOString(), version: prior.version + 1 })
    .eq("workspace_id", workspaceId).eq("id", prior.id).eq("version", prior.version)
    .select(PROJECT_COLUMNS).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(trNow("Another session changed the project. Reopen it to see the latest version; this change did not overwrite it."));
  return data as StudioRecord;
}
