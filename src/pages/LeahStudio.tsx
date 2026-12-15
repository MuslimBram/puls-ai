import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ArrowLeft, Clock, FolderOpen, History, Loader2, Plug, Save, Search, Sparkles } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { StudioFormatBar, StudioModelPicker, StudioToolsMenu, type StudioProvider } from "@/components/leah/studio/StudioBriefTools";
import { StudioProjectList } from "@/components/leah/studio/StudioProjectList";
import { getStudioProject, isStudioKind, listStudioProjects, saveStudioProject, studioLabels, STUDIO_KINDS, type StudioBrief, type StudioKind, type StudioRecord, type StudioSummary } from "@/components/leah/studio/studioProjects";
import { permittedAsset } from "@/components/leah/studio/videoStudio";
import { STUDIO_ASSET_SELECTION } from "@/components/leah/studio/assetSelection";
import type { StudioPlan } from "../../supabase/functions/_shared/leah-studio-plan";
import { useTr } from "@/lib/uiSq";

const HtmlStudioPanel = lazy(() => import("@/components/leah/studio/HtmlStudioPanel").then((m) => ({ default: m.HtmlStudioPanel })));
const WebStudioPanel = lazy(() => import("@/components/leah/studio/WebStudioPanel").then((m) => ({ default: m.WebStudioPanel })));
const PhotoStudioPanel = lazy(() => import("@/components/leah/studio/PhotoStudioPanel").then((m) => ({ default: m.PhotoStudioPanel })));
const ModelStudioPanel = lazy(() => import("@/components/leah/studio/ModelStudioPanel").then((m) => ({ default: m.ModelStudioPanel })));
const VideoStudioPanel = lazy(() => import("@/components/leah/studio/VideoStudioPanel").then((m) => ({ default: m.VideoStudioPanel })));

const empty = (brief = ""): StudioBrief => ({ brief, clarification: "", value: {} });
const hints: Record<StudioKind, string> = {
  website: "E.g. a presentation page for a pastry shop, with the menu and opening hours.",
  webapp: "E.g. a preparation checklist for a training, with tasks that can be ticked off.",
  app: "E.g. an app for noting the steps of a field inspection.",
  model: "E.g. a small house with a red roof, a yard and a tree.",
  video: "E.g. a 1-minute video about Tirana, with views of the square and Albanian captions.",
  photo: "E.g. remove the object from the right corner or add the logo over the photo.",
};
const blankQuestion: Record<Exclude<StudioKind, "photo">, string> = {
  website: "Who is the page for and what should it tell visitors?",
  webapp: "What main action should the user take in the web app?",
  app: "What should the user do in the mobile app?",
  model: "What object or scene do you want to create in 3D?",
  video: "What is the video about and what should the viewer understand at the end?",
};

type Session = { session_token?: string; role?: string; error?: string; providers?: StudioProvider[] };
type PlanReply = { plan?: StudioPlan; usage?: { totalTokens?: number | null }; error?: string };
function problem(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return fallback;
}
async function invokeProblem(error: unknown, fallback: string) {
  const ctx = error && typeof error === "object" && "context" in error ? error.context : undefined;
  if (ctx instanceof Response) {
    const data = await ctx.clone().json().catch(() => null);
    if (typeof data?.error === "string") return data.error;
  }
  return problem(error, fallback);
}

export default function LeahStudio() {
  const tr = useTr();
  const { workspace, loading } = useWorkspace();
  const { user, loading: authLoading } = useAuth();
  return <DashboardLayout>
    {loading || authLoading ? <p role="status" className="p-6">{tr("Opening Studio…")}</p>
      : workspace?.id && user ? <WorkspaceStudio key={workspace.id + user.id} workspaceId={workspace.id} />
        : <div className="mx-auto max-w-3xl p-6"><Link to="/leah" className="underline">{tr("Open LEAH and choose the business for the project.")}</Link></div>}
  </DashboardLayout>;
}

function WorkspaceStudio({ workspaceId }: { workspaceId: string }) {
  const tr = useTr();
  const [params, setParams] = useSearchParams();
  const id = params.get("project");
  const requestedKind = params.get("new");
  const hasPublicAsset = params.get("publicAsset") === "1";
  const navigationState = useLocation().state as { brief?: unknown } | null;
  const suppliedBrief = typeof navigationState?.brief === "string" ? navigationState.brief.slice(0, 1800) : "";
  const [rows, setRows] = useState<StudioSummary[]>([]);
  const [record, setRecord] = useState<StudioRecord | null>(null);
  const [kind, setKind] = useState<StudioKind>(isStudioKind(requestedKind) ? requestedKind : "website");
  const [title, setTitle] = useState("");
  const [draft, setDraft] = useState<StudioBrief>(() => empty(suppliedBrief));
  const [session, setSession] = useState("");
  const [providers, setProviders] = useState<StudioProvider[]>([]);
  const [selectedProvider, setSelectedProvider] = useState("auto");
  const briefRef = useRef<HTMLTextAreaElement>(null);
  const [projectFilter, setProjectFilter] = useState("");
  const [message, setMessage] = useState("");
  const [problemText, setProblemText] = useState("");
  const [listError, setListError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [sessionError, setSessionError] = useState("");
  const [loadingProject, setLoadingProject] = useState(Boolean(id));
  const [working, setWorking] = useState<"ai" | "save" | null>(null);
  const [question, setQuestion] = useState("");
  const [loadedLocation, setLoadedLocation] = useState<string | null>(null);
  const nextLocation = id ?? `new:${requestedKind ?? ""}:${suppliedBrief}:${hasPublicAsset}`;
  const currentLocation = useRef(nextLocation);
  currentLocation.current = nextLocation;
  const savedNavigation = useRef<string | null>(null);
  const requestBusy = useRef(false);
  // A workspace switch remounts this component; pending responses cannot edit the new workspace.
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    let active = true;
    void listStudioProjects(workspaceId).then((data) => { if (active) setRows(data); })
      .catch((error) => { if (active) setListError(problem(error, tr("The projects did not load."))); });
    void supabase.functions.invoke<Session>("leah-session", { body: { workspace_id: workspaceId, mode: "direct" } }).then(async ({ data, error }) => {
      if (!active) return;
      if (data?.session_token && ["owner", "admin", "super_admin"].includes(data.role ?? "")) { setSession(data.session_token); setProviders(data.providers ?? []); }
      else {
        const detail = data?.error ?? await invokeProblem(error, tr("The project can be edited by hand. Generating needs an active LEAH session."));
        if (active) setSessionError(detail);
      }
    }).catch((error) => { if (active) setSessionError(problem(error, tr("The LEAH session did not open."))); });
    return () => { active = false; };
  }, [workspaceId]);

  useEffect(() => {
    if (savedNavigation.current === nextLocation) {
      savedNavigation.current = null;
      setLoadedLocation(nextLocation);
      return;
    }
    let active = true;
    setProblemText(""); setLoadError(""); setMessage(""); setQuestion("");
    if (id) {
      setLoadingProject(true);
      void getStudioProject(workspaceId, id).then((data) => {
        if (!active) return;
        setRecord(data); setKind(data.kind); setTitle(data.title); setDraft(data.current);
        setLoadedLocation(nextLocation);
      }).catch((error) => {
        if (active) { setRecord(null); setLoadError(problem(error, tr("The project did not open."))); }
      }).finally(() => { if (active) setLoadingProject(false); });
    } else {
      setLoadingProject(false); setRecord(null);
      setKind(isStudioKind(requestedKind) ? requestedKind : "website");
      setTitle("");
      const next = empty(suppliedBrief);
      if (hasPublicAsset && requestedKind === "video") {
        try {
          const asset: unknown = JSON.parse(sessionStorage.getItem(STUDIO_ASSET_SELECTION) ?? "null");
          if (permittedAsset(asset)) {
            next.value = { scenes: [{ id: crypto.randomUUID(), duration: asset.kind === "video" ? 3 : 5, start: 0, caption: "", asset }] };
          }
          // Keep it until a save or route change so sign-in or an accidental reload
          // does not lose the selection within the active browser tab.
        } catch { setProblemText(tr("The material did not open. Search for it from the video editor.")); }
      }
      setDraft(next); setLoadedLocation(nextLocation);
    }
    return () => { active = false; };
  }, [workspaceId, id, requestedKind, hasPublicAsset, suppliedBrief, nextLocation]);

  const navigationPending = loadedLocation !== nextLocation;
  const dirty = record
    ? JSON.stringify(draft) !== JSON.stringify(record.current) || title !== record.title
    : Boolean(title || draft.brief || draft.clarification || Object.keys(draft.value).length);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Work that is not published must not be lost: a changed project saves itself a few seconds after the last change.
  const meaningful = Boolean(title.trim() || draft.brief.trim().length >= 8 || Object.keys(draft.value).length);
  useEffect(() => {
    if (!dirty || !meaningful || working || loadingProject || navigationPending || loadError) return;
    const timer = window.setTimeout(() => { void save(true); }, 4000);
    return () => window.clearTimeout(timer);
    // save() reads the latest state when the timer fires, so it is deliberately not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, meaningful, working, loadingProject, navigationPending, loadError, draft, title]);

  async function save(auto = false) {
    if (requestBusy.current || navigationPending) return;
    const origin = nextLocation;
    requestBusy.current = true;
    setWorking("save"); setProblemText("");
    try {
      const ready = await saveStudioProject(workspaceId, kind, title, draft, record);
      if (!mounted.current || currentLocation.current !== origin) return;
      setRecord(ready); setTitle((current) => current === title ? ready.title : current);
      setDraft((current) => current === draft ? ready.current : current);
      setRows((all) => [ready, ...all.filter((p) => p.id !== ready.id)].slice(0, 60));
      setListError(""); setMessage(auto ? tr("Saved automatically, version {n}.").replace("{n}", String(ready.version)) : tr("Saved version {n}.").replace("{n}", String(ready.version)));
      if (!record) {
        if (hasPublicAsset) { try { sessionStorage.removeItem(STUDIO_ASSET_SELECTION); } catch { /* private mode */ } }
        savedNavigation.current = ready.id; setParams({ project: ready.id }, { replace: true });
      }
    } catch (error) {
      if (mounted.current && currentLocation.current === origin) setProblemText(problem(error, tr("The project was not saved.")));
    } finally {
      requestBusy.current = false;
      if (mounted.current) setWorking(null);
    }
  }

  async function generate() {
    if (kind === "photo" || !session || requestBusy.current || navigationPending) return;
    if (draft.brief.trim().length < 8) {
      setQuestion(tr(blankQuestion[kind]));
      return;
    }
    if (question && !draft.clarification.trim()) return;
    const origin = nextLocation;
    requestBusy.current = true;
    setWorking("ai"); setProblemText(""); setMessage("");
    try {
      const { data, error } = await supabase.functions.invoke<PlanReply>("leah-chat", {
        body: { action: "studio_plan", kind, user: draft.brief.trim(), clarification: draft.clarification.trim(), preferred_provider: selectedProvider === "auto" ? undefined : selectedProvider,
          draft: { webSpec: draft.value.webSpec, modelScene: draft.value.modelScene, videoPlan: draft.value.videoPlan } },
        headers: { "X-Leah-Session": session },
      });
      if (!mounted.current || currentLocation.current !== origin) return;
      if (error || !data?.plan) throw new Error(data?.error ?? await invokeProblem(error, tr("LEAH did not create a usable draft.")));
      if (!mounted.current || currentLocation.current !== origin) return;
      if (data.plan.type === "question") {
        setQuestion(data.plan.question);
        return;
      }
      const draftPlan = data.plan;
      setDraft((existing) => ({ ...existing, value: { ...existing.value, ...draftPlan.patch } }));
      setTitle((existing) => existing || draftPlan.title);
      setQuestion("");
      setMessage(`${tr("The draft is ready to edit.")}${data.usage?.totalTokens == null ? "" : ` ${tr("Tokens: {n}.").replace("{n}", String(data.usage.totalTokens))}`}`);
    } catch (error) {
      if (mounted.current && currentLocation.current === origin) setProblemText(problem(error, tr("Generating failed.")));
    } finally {
      requestBusy.current = false;
      if (mounted.current) setWorking(null);
    }
  }

  function changeValue(value: Record<string, unknown>) {
    setDraft((d) => ({ ...d, value }));
  }

  return <div className="mx-auto grid max-w-[92rem] gap-4 px-3 py-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
    <aside className="space-y-4 self-start rounded-xl border bg-card p-4">
      <Link to="/leah" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"><ArrowLeft className="size-4" /> {tr("LEAH Chat")}</Link>
      <h2 className="flex items-center gap-2 font-semibold"><FolderOpen className="size-4 text-primary" /> {tr("My projects")}</h2>
      {listError && <p role="alert" className="text-sm text-destructive">{listError}</p>}
      <label className="relative block"><Search className="pointer-events-none absolute left-2 top-2 size-3.5 text-muted-foreground" /><Input value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} placeholder={tr("Search projects")} aria-label={tr("Search projects")} className="h-7 pl-7 text-xs" /></label>
      <div className="max-h-[22rem] overflow-auto">
        <StudioProjectList rows={projectFilter.trim() ? rows.filter((r) => r.title.toLowerCase().includes(projectFilter.trim().toLowerCase())) : rows} activeId={id ?? undefined} keepDraft={dirty} />
      </div>
      <div className="grid grid-cols-2 gap-1 border-t pt-3 lg:grid-cols-1" aria-label={tr("New projects")}>
        {STUDIO_KINDS.map((k) => <Link key={k} to={`/leah/studio?new=${k}`}
          onClick={(event) => {
            if (dirty && !window.confirm(tr("You have unsaved changes. Open a new project?"))) { event.preventDefault(); return; }
            if (!id && requestedKind === k && !suppliedBrief && !hasPublicAsset) {
              event.preventDefault(); setTitle(""); setDraft(empty()); setMessage(""); setQuestion(""); setProblemText("");
            }
          }}
          className="rounded px-2 py-1.5 text-sm hover:bg-muted">+ {tr(studioLabels[k])}</Link>)}
      </div>
      <div className="space-y-0.5 border-t pt-3 text-sm">
        <Link to="/automations" className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-muted"><Clock className="size-4" /> {tr("Scheduled")}</Link>
        <Link to="/leah/plugins" className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-muted"><Plug className="size-4" /> {tr("Plugins")}</Link>
        <Link to="/leah/materiale" className="flex items-center gap-2 rounded px-2 py-1.5 text-primary hover:bg-muted"><Search className="size-4" /> {tr("Search public media")}</Link>
      </div>
    </aside>
    <main className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h1 className="flex items-center gap-2 text-2xl font-semibold"><Sparkles className="size-5 text-primary" /> {tr("LEAH Studio")}</h1>
          <p className="text-sm text-muted-foreground">{tr(studioLabels[kind])}{record ? ` · ${tr("version {n}").replace("{n}", String(record.version))}` : ` · ${tr("private draft")}`}</p></div>
        <Button disabled={Boolean(working) || loadingProject || navigationPending || Boolean(loadError)} onClick={() => void save()}>
          {working === "save" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
          {record ? tr("Save changes") : tr("Save project")}
        </Button>
      </div>
      {loadError ? <p role="alert" className="rounded border border-destructive p-3 text-destructive">{loadError}</p>
        : loadingProject || navigationPending ? <p role="status">{tr("Loading the project…")}</p> : <>
          <section className="space-y-3 rounded-xl border bg-card p-4">
            <label className="block space-y-1 text-sm"><span>{tr("Project title")}</span><Input maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={studioLabels[kind]} /></label>
            <div className="space-y-1 text-sm">
              <label htmlFor="studio-brief">{tr("Description for LEAH")}</label>
              {kind !== "photo" && <div className="flex items-center gap-2"><StudioModelPicker session={session} providers={providers} value={selectedProvider} onChange={setSelectedProvider} /><StudioToolsMenu /></div>}
              <Textarea id="studio-brief" ref={briefRef} maxLength={1800} value={draft.brief} placeholder={tr(hints[kind])} onChange={(e) => setDraft((d) => ({ ...d, brief: e.target.value }))} />
              <StudioFormatBar textareaRef={briefRef} value={draft.brief} onChange={(brief) => setDraft((d) => ({ ...d, brief: brief.slice(0, 1800) }))} />
            </div>
            {question && <div className="rounded-lg border p-3">
              <label className="space-y-1 text-sm"><span className="block font-medium">{tr("LEAH asks:")} {question}</span>
                <Textarea maxLength={1200} value={draft.clarification} onChange={(e) => setDraft((d) => ({ ...d, clarification: e.target.value }))} />
              </label>
            </div>}
            {kind !== "photo" && <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" disabled={!session || Boolean(working) || Boolean(question && !draft.clarification.trim() && draft.brief.trim().length >= 8)}
                onClick={() => {
                  if (draft.brief.trim().length < 8 && draft.clarification.trim().length >= 8) {
                    setDraft((d) => ({ ...d, brief: d.clarification, clarification: "" })); setQuestion(""); return;
                  }
                  void generate();
                }}>
                {working === "ai" && <Loader2 className="mr-2 size-4 animate-spin" />}
                {question ? (draft.brief.trim().length < 8 ? tr("Use the answer") : tr("Continue with the answer")) : tr("Prepare a draft with LEAH")}
              </Button>
              <span className="text-xs text-muted-foreground">{tr("Saving and manual editing use no AI tokens.")}</span>
            </div>}
            {sessionError && <p className="text-xs text-muted-foreground">{sessionError}</p>}
            {problemText && <p role="alert" className="text-sm text-destructive">{problemText}</p>}
            {message && <p role="status" className="text-sm text-primary">{message}</p>}
          </section>
          <section className="rounded-xl border bg-card p-4">
            <Suspense fallback={<p role="status">{tr("Opening the editor…")}</p>}>
              {kind === "video" ? <VideoStudioPanel value={draft.value} onChange={changeValue} brief={draft.brief} />
                : kind === "photo" ? <PhotoStudioPanel value={draft.value} onChange={changeValue} brief={draft.brief} workspaceId={workspaceId} sessionToken={session || undefined} />
                : kind === "model" ? <ModelStudioPanel value={draft.value} onChange={changeValue} brief={draft.brief} />
                : typeof draft.value.html === "string" && draft.value.html && (kind === "website" || kind === "webapp")
                  ? <HtmlStudioPanel html={draft.value.html} onClear={() => { if (window.confirm(tr("The full page will be replaced by field editing. Continue?"))) changeValue({ ...draft.value, html: undefined }); }} />
                  : <WebStudioPanel kind={kind} projectId={record?.id} value={draft.value} onChange={changeValue} />}
            </Suspense>
          </section>
          {Boolean(record?.previous.length) && <details className="space-y-2 rounded-xl border bg-card p-4">
            <summary className="cursor-pointer text-sm font-medium"><History className="mr-2 inline size-4" /> {tr("Earlier versions")}</summary>
            <p className="text-xs text-muted-foreground">{tr("Restoring opens a draft. The current version is kept in the history when you click Save.")}</p>
            <ul className="space-y-1">{record?.previous.map((revision) => <li key={revision.version}>
              <button type="button" className="rounded px-2 py-1 text-sm underline-offset-4 hover:underline" onClick={() => {
                if (dirty && !window.confirm(tr("Replace the unsaved changes?"))) return;
                setTitle(revision.title); setDraft(revision.current); setMessage(tr("Version {n} opened as a draft.").replace("{n}", String(revision.version)));
              }}>v{revision.version} · {revision.title}</button>
            </li>)}</ul>
          </details>}
        </>}
    </main>
  </div>;
}
