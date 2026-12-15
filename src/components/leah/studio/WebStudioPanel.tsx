import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { WebStudioView } from "./WebStudioView";
import { exportExpoProject } from "./webStudioExpoZip";
import { readWebSpec, type WebSpec, type WebStudioKind } from "./webStudioSpec";
import { useTr } from "@/lib/uiSq";

type Props = { kind: WebStudioKind; projectId?: string; value: Record<string, unknown>; onChange: (value: Record<string, unknown>) => void };
type Publication = { published: boolean; slug?: string; version?: number };
const inputClass = "w-full rounded-md border bg-background px-2 py-1 text-xs";
const buttonClass = "rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-50";

export function WebStudioPanel({ kind, projectId, value, onChange }: Props) {
  const tr = useTr();
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id;
  const spec = readWebSpec(value.webSpec);
  const set = (next: Partial<WebSpec>) => onChange({ ...value, webSpec: readWebSpec({ ...spec, ...next }) });
  const [openSection, setOpenSection] = useState<number | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const [publication, setPublication] = useState<Publication | null>(null);
  const [confirmation, setConfirmation] = useState<"publish" | "unpublish" | null>(null);

  useEffect(() => {
    let active = true;
    setPublication(null);
    if (!workspaceId || !projectId || kind === "app") return;
    void supabase.rpc("leah_studio_manage_publication" as never, {
      p_workspace: workspaceId, p_project: projectId, p_action: "status",
    } as never).then(({ data, error }) => {
      if (active && !error) setPublication(data as Publication);
    });
    return () => { active = false; };
  }, [workspaceId, projectId, kind]);

  async function changePublication(action: "publish" | "unpublish") {
    if (!workspaceId || !projectId) return;
    setPublishing(true);
    setConfirmation(null);
    setError("");
    try {
      const { data, error } = await supabase.rpc("leah_studio_manage_publication" as never, {
        p_workspace: workspaceId, p_project: projectId, p_action: action, p_kind: kind,
        ...(action === "publish" ? { p_spec: spec } : {}),
      } as never);
      if (error) throw error;
      setPublication(data as Publication);
    } catch {
      setError(tr("The publication was not changed. Check that you are the owner or an administrator and try again."));
    } finally { setPublishing(false); }
  }

  function downloadApp() {
    const objectUrl = URL.createObjectURL(new Blob([exportExpoProject(spec)], { type: "application/zip" }));
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = "leah-expo-app.zip";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  return <div className="space-y-2.5 text-xs">
    <label className="block text-xs">{tr("Title")}<input className={inputClass} value={spec.title} maxLength={100} onChange={event => set({ title: event.target.value })} /></label>
    <label className="block text-xs">{tr("Summary")}<textarea className={inputClass} value={spec.summary} maxLength={600} onChange={event => set({ summary: event.target.value })} /></label>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="block text-xs">{tr("Intro label")}<input className={inputClass} value={spec.badge} maxLength={70} onChange={event => set({ badge: event.target.value })} /></label>
      <label className="block text-xs">{tr("Main button")}<input className={inputClass} value={spec.primaryCta} maxLength={50} onChange={event => set({ primaryCta: event.target.value })} /></label>
      <label className="block text-xs">{tr("Secondary button")}<input className={inputClass} value={spec.secondaryCta} maxLength={50} onChange={event => set({ secondaryCta: event.target.value })} /></label>
    </div>
    <label className="flex items-center gap-3 text-xs">{tr("Accent colour")}<input type="color" value={spec.accent} onChange={event => set({ accent: event.target.value })} /></label>
    {spec.sections.map((section, index) => {
      const open = openSection === index;
      const update = (patch: Partial<WebSpec["sections"][number]>) => set({ sections: spec.sections.map((s, i) => i === index ? { ...s, ...patch } : s) });
      return <section key={index} className="rounded-md border">
        <div className="flex items-center justify-between gap-3 px-2 py-1.5">
          <span className="min-w-0 truncate text-xs font-semibold">{tr("Section")} {index + 1}{section.heading ? ` · ${section.heading}` : ""}</span>
          <button type="button" className={buttonClass} aria-expanded={open} onClick={() => setOpenSection(open ? null : index)}>{(open ? tr("Close section {n}") : tr("Open section {n}")).replace("{n}", String(index + 1))}</button>
        </div>
        {open && <div className="space-y-1 border-t p-3">
          <label className="block text-xs">{tr("Small label")}<input className={inputClass} value={section.eyebrow} maxLength={60} onChange={event => update({ eyebrow: event.target.value })} /></label>
          <label className="block text-xs">{tr("Section title")}<input className={inputClass} value={section.heading} maxLength={100} onChange={event => update({ heading: event.target.value })} /></label>
          <label className="block text-xs">{tr("Content")}<textarea className={inputClass} value={section.body} maxLength={1400} onChange={event => update({ body: event.target.value })} /></label>
          <label className="block text-xs">{tr("Key points (one per line)")}<textarea className={inputClass} value={section.bullets.join("\n")} maxLength={700} onChange={event => update({ bullets: event.target.value.split(/\r?\n/).map(v => v.trim()).filter(Boolean).slice(0, 5) })} /></label>
          <button type="button" className={buttonClass} onClick={() => { setOpenSection(null); set({ sections: spec.sections.filter((_, i) => i !== index) }); }}>{tr("Remove section")} {index + 1}</button>
        </div>}
      </section>;
    })}
    <button type="button" className={buttonClass} disabled={spec.sections.length >= 8} onClick={() => { setOpenSection(spec.sections.length); set({ sections: [...spec.sections, { eyebrow: "", heading: "", body: "", bullets: [] }] }); }}>{tr("Add section")}</button>
    <label className="block text-xs">{tr("Closing text")}<input className={inputClass} value={spec.footer} maxLength={180} onChange={event => set({ footer: event.target.value })} /></label>
    {kind !== "website" && <label className="block text-sm">{tr("Interactive tasks (one per line, up to 12)")}
      <TaskInput items={spec.items} onCommit={items => set({ items })} />
    </label>}
    <details className="rounded-md border">
      <summary className="cursor-pointer px-2 py-1.5 text-xs font-semibold">{tr("Preview")}</summary>
      <WebStudioView spec={spec} interactive={kind !== "website"} />
    </details>
    {kind === "app" ? <div className="space-y-2">
      <button type="button" className={buttonClass} onClick={downloadApp} disabled={!spec.title.trim()}>{tr("Download the Expo project (.zip)")}</button>
      <p className="text-xs text-muted-foreground">{tr("Open the ZIP and follow the README. This is an Android/iOS project, not a signed app or one published in stores.")}</p>
    </div> : <div className="space-y-2">
      {publication?.published && publication.slug && <p className="text-sm"><a className="underline" href={`/leah-site/${publication.slug}`} target="_blank" rel="noopener noreferrer">{tr("Open the public page")}</a> · {tr("Version")} {publication.version}</p>}
      {confirmation ? <div className="space-y-2 rounded-md border p-3 text-sm">
        <p>{confirmation === "publish" ? tr("The title, content and task list will be public. Do not include private data.") : tr("The public link will no longer show this version.")}</p>
        <button type="button" className={buttonClass} onClick={() => void changePublication(confirmation)}>{tr("Confirm")}</button>
        <button type="button" className={buttonClass} onClick={() => setConfirmation(null)}>{tr("Cancel")}</button>
      </div> : <>
        <button type="button" className={buttonClass} disabled={!projectId || !spec.title.trim() || publishing} onClick={() => setConfirmation("publish")}>{publication?.published ? tr("Update the public version") : tr("Publish online")}</button>
        {publication?.published && <button type="button" className={buttonClass} disabled={publishing} onClick={() => setConfirmation("unpublish")}>{tr("Unpublish")}</button>}
      </>}
      {!projectId && <p className="text-xs text-muted-foreground">{tr("Save the project before publishing it.")}</p>}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </div>}
  </div>;
}
function TaskInput({ items, onCommit }: { items: string[]; onCommit: (value: string[]) => void }) {
  const [draft, setDraft] = useState(items.join("\n"));
  const persisted = items.join("\n");
  useEffect(() => { setDraft(persisted); }, [persisted]);
  return <textarea className={inputClass} value={draft} maxLength={1450} onChange={event => setDraft(event.target.value)} onBlur={() => {
    const lines = draft.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 12).map(s => s.slice(0, 120));
    setDraft(lines.join("\n"));
    if (lines.join("\n") !== persisted) onCommit(lines);
  }} />;
}
