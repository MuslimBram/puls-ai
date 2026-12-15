import { type ChangeEvent, type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { AudioLines, BookOpen, Bold, Bot, Check, ChevronDown, Download, FileUp, Image as ImageIcon, ImagePlus, Link2, LibraryBig, Loader2, Lock, MessageSquare, PenLine, Plug, Plus, Search, ShieldAlert, Send, Smile, Sparkles, Strikethrough, Underline, Video, X } from "lucide-react";
import { useTr } from "@/lib/uiSq";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { type LeahThread } from "@/components/leah/LeahThreadList";
import { toast } from "@/components/ui/sonner";
import { LeahChatNavigator, LeahWorkingIndicator, LeahScrollUpButton, formatDuration, leahMessageId } from "@/components/leah/LeahChatNavigator";
import { LeahBillingCard } from "@/components/leah/LeahBillingCard";
import { LeahSelectionBar, type SelectionAction } from "@/components/leah/LeahSelectionBar";
import { detectIdentityQuestion, detectMediaIntent, detectStudioEdit, detectStudioIntent, detectVoice, spokenText } from "@/lib/leahIntent";
import { saveStudioProject, studioLabels, type StudioKind, type StudioRecord } from "@/components/leah/studio/studioProjects";
import i18n from "@/i18n";
import type { StudioPlan } from "../../supabase/functions/_shared/leah-studio-plan";
import { LeahWorkPanel, LeahCreateMenus, type LeahOutputKind } from "@/components/leah/LeahWorkPanel";
import { LeahSidebar } from "@/components/leah/LeahSidebar";
import { LeahTokensPopup } from "@/components/leah/LeahTokensPopup";
import { WorkPanelPortal } from "@/components/WorkPanelPortal";
import { openPanelPage, setWorkPanelOpen, useRegisterWorkPanel } from "@/lib/layoutPanels";

const IDENTITY_ANSWER = "I am LEAH, the work assistant of your account. In this chat I write texts, ads and documents. Ask me to make a page, a web app or an app and I open the draft in the panel beside the chat, and you can ask for changes there. With the Image, Video and Voice buttons I make photos, videos and voice. Videos from public material, photo edits and 3D models are made in LEAH Studio. What shall we make first?";

type MediaKind = "image" | "video" | "voice";
type MediaJob = { id: string; kind: MediaKind; status: string; output_path: string | null; error: string | null; prompt?: string; created_at?: string };
type ToolCallSummary = { connector: string; tool: string; access: "read" | "write"; status: string };
type Message = { role: "user" | "assistant"; content: string; media?: MediaJob; at?: string; tools?: ToolCallSummary[]; ms?: number; tokens?: { input: number; output: number; total: number } };
type PendingAction = { id: string; connector_name: string; tool_name: string; tool_title: string | null; description: string; arguments: Record<string, unknown>; expires_at: string };
type ChatReply = { usage?: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null }; text?: string; error?: string; thread_id?: string; provider?: string; pending_action?: PendingAction; tool_calls?: ToolCallSummary[]; connector_errors?: Array<{ connector: string; code: string }>; switched_from?: Array<{ provider: string; reason: "no_credit" | "invalid_key" | "forbidden" }> };
const PROVIDER_NAMES: Record<string, string> = { anthropic: "Anthropic Claude", openai: "OpenAI", gemini: "Google Gemini", deepseek: "DeepSeek", mistral: "Mistral", groq: "Groq", xai: "xAI Grok", kimi: "Kimi", zai: "Z.ai GLM", openrouter: "OpenRouter", cerebras: "Cerebras", fireworks: "Fireworks" };
type Mode = "text" | MediaKind;

function tokensOf(usage: ChatReply["usage"]): Message["tokens"] {
  if (!usage || usage.totalTokens == null) return undefined;
  return { input: usage.inputTokens ?? 0, output: usage.outputTokens ?? 0, total: usage.totalTokens };
}

function MediaResult({ job }: { job: MediaJob }) {
  const tr = useTr();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (job.status !== "succeeded" || !job.output_path) return;
    let alive = true;
    void supabase.storage.from("leah-attachments").createSignedUrl(job.output_path, 3600).then(({ data }) => {
      if (alive) setUrl(data?.signedUrl ?? null);
    });
    return () => { alive = false; };
  }, [job.status, job.output_path]);
  if (job.status === "failed") return <span className="text-destructive">{tr("Generation failed")}: {job.error ?? ""}</span>;
  if (job.status !== "succeeded") return <span className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{job.kind === "video" ? tr("The video is being made. This can take a few minutes…") : tr("Generating…")}</span>;
  if (!url) return <Loader2 className="h-4 w-4 animate-spin" />;
  return <div className="space-y-2">
    {job.kind === "image" && <img src={url} alt={job.prompt ?? ""} className="max-h-[480px] rounded-lg" />}
    {job.kind === "video" && <video src={url} controls className="max-h-[480px] rounded-lg" />}
    {job.kind === "voice" && <audio src={url} controls className="w-72 max-w-full" />}
    <a href={url} download className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><Download className="h-3 w-3" />{tr("Download")}</a>
  </div>;
}
type LeahProvider = { provider: string; model: string | null; validation_status: string };
type PlatformModel = { provider: string; model: string; label: string };
type LeahAttachment = { name: string; path: string; size: number };
type Session = { session_token?: string; role?: string; error?: string; providers?: LeahProvider[] };
async function functionError(error: unknown, fallback: string) {
  const response = (error as { context?: Response } | null)?.context;
  if (response?.clone) {
    try {
      const body = (await response.clone().json()) as { error?: string };
      if (body.error) return body.error;
    } catch {}
  }
  return error instanceof Error ? error.message : fallback;
}

export default function LeahChatRuntime() {
  const navigate = useNavigate();
  const { workspace, workspaces, loading: workspaceLoading, switchWorkspace } = useWorkspace();
  const { user, loading: authLoading } = useAuth();
  const [session, setSession] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [providers, setProviders] = useState<LeahProvider[]>([]);
  const [selectedProvider, setSelectedProvider] = useState("auto");
  const [platformModels, setPlatformModels] = useState<PlatformModel[]>([]);
  const [attachments, setAttachments] = useState<LeahAttachment[]>([]);
  const [threads, setThreads] = useState<LeahThread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  // When LEAH started the current answer, for the timer and the time under each answer.
  const [genStartedAt, setGenStartedAt] = useState<number | null>(null);
  useEffect(() => { setGenStartedAt(loading ? Date.now() : null); }, [loading]);
  const genStartRef = useRef<number | null>(null);
  genStartRef.current = genStartedAt;
  const elapsed = () => (genStartRef.current ? Date.now() - genStartRef.current : undefined);
  const chatRef = useRef<HTMLDivElement>(null);
  const msgsRef = useRef<HTMLDivElement>(null);
  // Tokens already spent in a reopened conversation (from the server), plus the answers received now.
  const [threadBase, setThreadBase] = useState({ input: 0, output: 0, total: 0 });
  const tokenTotals = messages.reduce((sum, m) => m.tokens ? { input: sum.input + m.tokens.input, output: sum.output + m.tokens.output, total: sum.total + m.tokens.total } : sum, threadBase);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [toolMenuOpen, setToolMenuOpen] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [emojiMenuOpen, setEmojiMenuOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("text");
  const tr = useTr();
  const trRef = useRef(tr);
  trRef.current = tr;
  const [searchParams, setSearchParams] = useSearchParams();
  // "Create with LEAH" from the Plugins page opens here with a prepared request.
  useEffect(() => {
    const prompt = searchParams.get("prompt");
    if (!prompt) return;
    setInput(prompt.slice(0, 2000));
    searchParams.delete("prompt");
    setSearchParams(searchParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const loadThreads = useCallback(async (workspaceId: string) => {
    const { data } = await (supabase as any)
      .from("leah_work_threads")
      .select("id, title, updated_at, pinned_at, archived_at")
      .eq("workspace_id", workspaceId)
      .order("updated_at", { ascending: false })
      .limit(200);
    setThreads((data ?? []) as LeahThread[]);
  }, []);

  const openThread = async (id: string) => {
    const { data, error: loadError } = await (supabase as any)
      .from("leah_work_history")
      .select("user_message, assistant_message, created_at")
      .eq("thread_id", id)
      .order("created_at", { ascending: true });
    if (loadError) return setError(loadError.message);
    const { data: jobs } = await (supabase as any)
      .from("leah_media_jobs")
      .select("id, kind, status, output_path, error, prompt, created_at")
      .eq("thread_id", id)
      .order("created_at", { ascending: true });
    const rows = (data ?? []) as { user_message: string; assistant_message: string; created_at: string }[];
    const textMessages: Message[] = rows.flatMap((row) => [
      { role: "user" as const, content: row.user_message, at: row.created_at },
      { role: "assistant" as const, content: row.assistant_message, at: row.created_at },
    ]);
    const mediaMessages: Message[] = ((jobs ?? []) as MediaJob[]).flatMap((job) => [
      { role: "user" as const, content: job.prompt ?? "", at: job.created_at },
      { role: "assistant" as const, content: "", media: job, at: job.created_at },
    ]);
    // Stable sort keeps each question before its answer.
    setMessages([...textMessages, ...mediaMessages].sort((a, b) => (a.at ?? "").localeCompare(b.at ?? "")));
    setThreadId(id);
    setThreadBase({ input: 0, output: 0, total: 0 });
    if (session) {
      void supabase.functions.invoke<{ input?: number; output?: number; total?: number }>("leah-chat", { body: { action: "thread_tokens", thread_id: id }, headers: { "X-Leah-Session": session } })
        .then(({ data }) => { if (data && typeof data.total === "number") setThreadBase({ input: data.input ?? 0, output: data.output ?? 0, total: data.total }); });
    }
    setPending(null);
    setError(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const newThread = () => { studioProject.current = null; studioQuestion.current = null; setThreadId(null); setThreadBase({ input: 0, output: 0, total: 0 }); setPending(null); setMessages([]); setAttachments([]); textareaRef.current?.focus(); };

  const renameThread = async (id: string, title: string) => {
    const { error: renameError } = await (supabase as any).from("leah_work_threads").update({ title }).eq("id", id);
    if (renameError) return void toast.error(renameError.message);
    setThreads((current) => current.map((t) => (t.id === id ? { ...t, title } : t)));
  };

  const deleteThread = async (id: string) => {
    const { error: deleteError } = await (supabase as any).from("leah_work_threads").delete().eq("id", id);
    if (deleteError) return void toast.error(deleteError.message);
    setThreads((current) => current.filter((t) => t.id !== id));
    if (threadId === id) newThread();
  };

  const patchThread = async (id: string, patch: Partial<LeahThread>) => {
    const { error: updateError } = await (supabase as any).from("leah_work_threads").update(patch).eq("id", id);
    if (updateError) return void toast.error(updateError.message);
    setThreads((current) => current.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  };
  const pinThread = (id: string, pinned: boolean) => patchThread(id, { pinned_at: pinned ? new Date().toISOString() : null });
  const archiveThread = async (id: string, archived: boolean) => {
    await patchThread(id, { archived_at: archived ? new Date().toISOString() : null });
    if (archived && threadId === id) newThread();
  };
  // Workspace members with access can open the link; it never makes the conversation public.
  const shareThread = async (id: string) => {
    const url = `${window.location.origin}/leah?thread=${id}`;
    try { await navigator.clipboard.writeText(url); toast.success(tr("Link copied. Only members of this business can open it.")); }
    catch { window.prompt(tr("Copy this link"), url); }
  };
  const downloadThread = async (id: string) => {
    const thread = threads.find((t) => t.id === id);
    const [{ data: rows }, { data: jobs }] = await Promise.all([
      (supabase as any).from("leah_work_history").select("user_message, assistant_message, created_at").eq("thread_id", id).order("created_at"),
      (supabase as any).from("leah_media_jobs").select("kind, prompt, status, output_path, created_at").eq("thread_id", id).order("created_at"),
    ]);
    const parts = [
      ...((rows ?? []) as { user_message: string; assistant_message: string; created_at: string }[]).map((r) => ({ at: r.created_at, text: `**${tr("You")}:** ${r.user_message}

**LEAH:** ${r.assistant_message}` })),
      ...((jobs ?? []) as { kind: string; prompt: string; status: string; output_path: string | null; created_at: string }[]).map((j) => ({ at: j.created_at, text: `**${tr("You")} (${j.kind}):** ${j.prompt}

**LEAH:** ${j.status === "succeeded" ? j.output_path : j.status}` })),
    ].sort((a, b) => a.at.localeCompare(b.at));
    const body = `# ${thread?.title ?? "LEAH"}

` + parts.map((p) => `_${new Date(p.at).toLocaleString()}_

${p.text}`).join("\n\n---\n\n");
    const blob = new Blob([body], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(thread?.title ?? "leah").replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60)}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const initialize = useCallback(async () => {
    if (authLoading || workspaceLoading) return;
    if (!user) {
      setInitializing(false);
      setError(trRef.current("Sign in to Pulse AI to open LEAH."));
      return;
    }
    if (!workspace?.id) {
      setInitializing(false);
      setError(workspaces.length ? trRef.current("Choose a business to open LEAH.") : trRef.current("No business is connected to this account yet."));
      return;
    }
    try {
      const { data, error: invokeError } = await supabase.functions.invoke<Session>("leah-session", {
        body: { workspace_id: workspace.id, mode: "direct" },
      });
      if (invokeError) throw new Error(await functionError(invokeError, "Could not open LEAH"));
      if (!data?.session_token) throw new Error(data?.error || "Could not open LEAH");
      setSession(data.session_token);
      setRole(data.role ?? null);
      // Clear the "no business yet" notice shown while businesses were still loading.
      setError(null);
      setProviders(data.providers ?? []);
      const { data: models } = await supabase.functions.invoke<{ platform?: PlatformModel[] }>("leah-chat", {
        body: { action: "models" }, headers: { "X-Leah-Session": data.session_token },
      });
      setPlatformModels(models?.platform ?? []);
      await loadThreads(workspace.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open LEAH");
    } finally {
      setInitializing(false);
    }
  }, [authLoading, user, workspace?.id, workspaceLoading, workspaces.length, loadThreads]);

  useEffect(() => { void initialize(); }, [initialize]);
  const sharedThread = searchParams.get("thread");
  useEffect(() => {
    if (!sharedThread || !session || !/^[0-9a-f-]{36}$/i.test(sharedThread)) return;
    void openThread(sharedThread);
    searchParams.delete("thread");
    setSearchParams(searchParams, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedThread, session]);

  const isAdmin = role === "admin" || role === "owner" || role === "super_admin";

  const uploadFiles = async (files: File[]) => {
    if (!workspace?.id || files.length === 0) return;
    setError(null);
    try {
      const uploaded: LeahAttachment[] = [];
      for (const file of files) {
        if (file.size > 10 * 1024 * 1024) throw new Error(trRef.current("The file is over the 10 MB limit"));
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const path = `${workspace.id}/${crypto.randomUUID()}-${safeName}`;
        const { error: uploadError } = await supabase.storage.from("leah-attachments").upload(path, file, {
          contentType: file.type || "application/octet-stream",
          upsert: false,
        });
        if (uploadError) throw uploadError;
        uploaded.push({ name: file.name, path, size: file.size });
      }
      setAttachments((current) => [...current, ...uploaded]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : trRef.current("Upload failed"));
    }
  };

  const uploadAttachments = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    try {
      await uploadFiles(files);
    } finally {
      event.target.value = "";
    }
  };

  // The right-hand work panel: latest generated images (to mark up) and the latest answer.
  useRegisterWorkPanel(isAdmin);
  // A page or app asked for in chat becomes a Studio draft that opens in the panel beside the chat.
  const studioProject = useRef<{ record: StudioRecord; kind: StudioKind } | null>(null);
  const studioQuestion = useRef<{ kind: StudioKind; brief: string } | null>(null);
  const runStudio = async (kind: "website" | "webapp" | "app", text: string) => {
    if (!workspace?.id || !session) return;
    const waiting = studioQuestion.current?.kind === kind ? studioQuestion.current : null;
    const prior = !waiting && studioProject.current?.kind === kind ? studioProject.current : null;
    // Pages and web apps are written as whole pages; an older field-based draft is revised the old way.
    const priorHtml = typeof prior?.record.current.value.html === "string" ? prior.record.current.value.html : "";
    const asPage = (kind === "website" || kind === "webapp") && !(prior && !priorHtml && prior.record.current.value.webSpec);
    const { data, error: invokeError } = await supabase.functions.invoke<{ plan?: StudioPlan | { type: "page"; title: string; html: string }; error?: string; reference?: { host: string; status: string } }>("leah-chat", {
      body: {
        action: "studio_plan", kind: asPage ? "page" : kind, user: (waiting ? waiting.brief : text).slice(0, 1800), clarification: waiting ? text.slice(0, 1200) : "",
        language: i18n.language, ...(asPage ? { current_html: priorHtml || undefined } : { draft: prior ? { webSpec: prior.record.current.value.webSpec } : undefined }),
      },
      headers: { "X-Leah-Session": session },
    });
    if (invokeError || !data?.plan) throw new Error(data?.error || await functionError(invokeError, "LEAH did not return a usable draft."));
    if (data.plan.type === "question") {
      studioQuestion.current = { kind, brief: waiting ? waiting.brief : text };
      setMessages((current) => [...current, { role: "assistant", content: data.plan.type === "question" ? data.plan.question : "", ms: elapsed() }]);
      return;
    }
    studioQuestion.current = null;
    const brief = waiting ? waiting.brief : prior ? prior.record.current.brief : text;
    const plan = data.plan;
    const value = plan.type === "page" ? { html: plan.html } : { ...(prior?.record.current.value ?? {}), ...plan.patch };
    const record = await saveStudioProject(workspace.id, kind, plan.title || prior?.record.title || studioLabels[kind],
      { brief, clarification: "", value }, prior?.record);
    studioProject.current = { record, kind };
    const source = data.reference;
    const sourceNote = !source ? "" : source.status === "read" ? `${tr("I read the public page")} ${source.host}. `
      : `${tr("I could not read the page")} ${source.host}; ${tr("the draft comes only from your request.")} `;
    openPanelPage(`/leah/studio?project=${record.id}&r=${record.version}`);
    setMessages((current) => [...current, { role: "assistant", content: `${sourceNote}${tr("The draft is ready and open in the panel:")} «${record.title}». ${tr("Tell me what to change, for example: add a section about the courses.")}`, ms: elapsed() }]);
  };

  const kindNames = { image: tr("Image"), video: tr("Video"), voice: tr("Voice") } as const;
  const panelResults = messages.flatMap((m) => (m.media && m.media.status === "succeeded" && m.media.output_path ? [{ id: m.media.id, path: m.media.output_path, kind: m.media.kind }] : []))
    .map((result, i) => ({ ...result, label: `${kindNames[result.kind]} ${i + 1}` }));
  // Every new finished result opens the work panel beside the chat, as it does for the first answer.
  const resultsSeen = useRef(panelResults.length);
  useEffect(() => {
    if (panelResults.length > resultsSeen.current) setWorkPanelOpen(true);
    resultsSeen.current = panelResults.length;
  }, [panelResults.length]);
  const addNote = (text: string) => {
    setInput((current) => `${current ? `${current}\n` : ""}${text}`.slice(0, 2000));
    toast.success(tr("Note added to the chat. Write what you want LEAH to change."));
    textareaRef.current?.focus();
  };
  const latestText = [...messages].reverse().find((m) => m.role === "assistant" && !m.media && m.content.trim())?.content ?? null;
  const attachAnnotation = async (file: File) => {
    await uploadFiles([file]);
    toast.success(tr("Note added to the chat. Write what you want LEAH to change."));
    textareaRef.current?.focus();
  };

  // "Create ..." in the panel starts a request in the chat; LEAH answers with the content as text.
  const OUTPUT_PROMPTS: Record<LeahOutputKind, string> = {
    page: "Create a web page (complete HTML in one file) for: ",
    document: "Write a complete document for: ",
    presentation: "Create a slide presentation (title and bullet points for each slide) for: ",
    spreadsheet: "Create a spreadsheet (columns and rows, in table format) for: ",
    site: "Create a multi-page site (structure and content of each page) for: ",
  };
  const startOutput = (kind: LeahOutputKind) => {
    if (kind === "page" || kind === "site") {
      navigate("/leah/studio?new=website", { state: { brief: input.trim().slice(0, 1800) } });
      return;
    }
    setMode("text");
    setInput(tr(OUTPUT_PROMPTS[kind]));
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };
  const startMode = (next: "image" | "video" | "voice") => {
    setMode(next);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };

  // A finished answer is shown from its first line, not from its end.
  const wasLoading = useRef(false);
  useEffect(() => {
    if (loading) { wasLoading.current = true; return; }
    if (!wasLoading.current) return;
    wasLoading.current = false;
    const last = messages.length - 1;
    if (last >= 0 && messages[last].role === "assistant") {
      window.setTimeout(() => document.getElementById(leahMessageId(last))?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    }
  }, [loading, messages]);

  // The work panel opens by itself once, after the visitor has actually worked (a request finished).
  const didWork = useRef(false);
  const autoOpened = useRef(false);
  useEffect(() => {
    if (loading) { didWork.current = true; return; }
    if (didWork.current && !autoOpened.current && messages.length > 0 && !error) {
      autoOpened.current = true;
      setWorkPanelOpen(true);
    }
  }, [loading, messages.length, error]);

  const wrapSelection = (prefix: string, suffix: string, fallback: string) => {
    const element = textareaRef.current;
    const start = element?.selectionStart ?? input.length;
    const end = element?.selectionEnd ?? input.length;
    const selected = input.slice(start, end) || fallback;
    const next = input.slice(0, start) + prefix + selected + suffix + input.slice(end);
    setInput(next);
    requestAnimationFrame(() => {
      element?.focus();
      const cursor = start + prefix.length + selected.length + suffix.length;
      element?.setSelectionRange(cursor, cursor);
    });
  };

  const insertEmoji = (emoji: string) => {
    const element = textareaRef.current;
    const cursor = element?.selectionStart ?? input.length;
    setInput(input.slice(0, cursor) + emoji + input.slice(cursor));
    setEmojiMenuOpen(false);
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(cursor + emoji.length, cursor + emoji.length);
    });
  };

  const send = async (event: FormEvent | KeyboardEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text || loading || !session || !isAdmin || pending) return;
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setInput("");
    setLoading(true);
    setError(null);
    if (mode === "text" && attachments.length === 0 && detectIdentityQuestion(text)) {
      setMessages((current) => [...current, { role: "assistant", content: tr(IDENTITY_ANSWER), ms: elapsed() }]);
      setLoading(false);
      return;
    }
    const mediaKind = mode !== "text" ? mode : attachments.length === 0 ? detectMediaIntent(text) : null;
    const studioKind = mode === "text" && attachments.length === 0 && !mediaKind && workspace?.id
      ? (studioQuestion.current?.kind ?? detectStudioIntent(text) ?? (studioProject.current && detectStudioEdit(text) ? studioProject.current.kind : null))
      : null;
    if (studioKind === "website" || studioKind === "webapp" || studioKind === "app") {
      try {
        await runStudio(studioKind, text);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "LEAH generation failed");
      } finally {
        setLoading(false);
      }
      return;
    }
    if (mediaKind) {
      try {
        const { data, error: invokeError } = await supabase.functions.invoke<MediaJob & { error?: string; thread_id?: string }>("leah-chat", {
          body: { action: "media", media: mediaKind === "voice"
            ? { kind: mediaKind, prompt: (mode === "text" ? spokenText(text) : null) ?? text, voice: detectVoice(text) }
            : { kind: mediaKind, prompt: text }, thread_id: threadId ?? undefined },
          headers: { "X-Leah-Session": session },
        });
        if (invokeError) throw new Error(await functionError(invokeError, "LEAH generation failed"));
        if (!data?.id) throw new Error(data?.error || "LEAH returned no result");
        setMessages((current) => [...current, { role: "assistant", content: "", media: data, ms: elapsed() }]);
        if (data.thread_id) setThreadId(data.thread_id);
        if (workspace?.id) await loadThreads(workspace.id);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "LEAH generation failed");
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      const { data, error: invokeError } = await supabase.functions.invoke<ChatReply>("leah-chat", {
        body: {
          user: text,
          conversation: next.filter((m) => !m.media && m.content).map(({ role, content }) => ({ role, content })),
          preferred_provider: selectedProvider === "auto" ? undefined : selectedProvider,
          attachments,
          thread_id: threadId ?? undefined,
        },
        headers: { "X-Leah-Session": session },
      });
      if (invokeError) throw new Error(await functionError(invokeError, "LEAH generation failed"));
      await applyReply(data);
      setAttachments([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "LEAH generation failed");
    } finally {
      setLoading(false);
    }
  };

  // Text selected in the chat: quote it into the box, or ask about it.
  const onSelectionAction = (action: SelectionAction, text: string) => {
    const quote = text.replace(/\s+/g, " ").slice(0, 600);
    const quoted = `> ${quote}\n\n`;
    setMode("text");
    setInput(action === "reply" ? quoted : action === "comment" ? `${quoted}${tr("Comment:")} ` : `${tr("Explain more about:")} «${quote}»`);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };

  // A reply is either LEAH's answer or a request to confirm an action that may
  // change or delete data in a connected plugin.
  const applyReply = async (data: ChatReply | null) => {
    if (data?.connector_errors?.length) {
      toast.warning(`${tr("Some plugins could not connect")}: ${data.connector_errors.map((e) => `${e.connector} (${e.code})`).join(", ")}`);
    }
    if (data?.switched_from?.length && data.text) {
      // The AI the user picked had no credit or its key failed; LEAH answered
      // with another one. Owners and admins also get a notification.
      const why = { no_credit: tr("out of credit"), invalid_key: tr("the key is not accepted"), forbidden: tr("the key has no permission") } as const;
      const list = data.switched_from.map((s) => `${PROVIDER_NAMES[s.provider] ?? s.provider} (${why[s.reason] ?? s.reason})`).join(", ");
      toast.warning(`${list}. ${tr("LEAH continued with")} ${PROVIDER_NAMES[data.provider ?? ""] ?? data.provider ?? tr("another AI")}.`, { duration: 9000 });
    }
    if (data?.thread_id) setThreadId(data.thread_id);
    if (data?.pending_action) {
      if (data.text?.trim()) setMessages((current) => [...current, { role: "assistant", content: data.text as string, tools: data.tool_calls, ms: elapsed(), tokens: tokensOf(data.usage) }]);
      setPending(data.pending_action);
      return;
    }
    if (!data?.text) throw new Error(data?.error || "LEAH returned no result");
    setMessages((current) => [...current, { role: "assistant", content: data.text as string, tools: data.tool_calls, ms: elapsed(), tokens: tokensOf(data.usage) }]);
    if (workspace?.id) await loadThreads(workspace.id);
  };

  const decide = async (decision: "approve" | "reject") => {
    if (!pending || !session || loading) return;
    const action = pending;
    setPending(null);
    setLoading(true);
    setError(null);
    try {
      const { data, error: invokeError } = await supabase.functions.invoke<ChatReply>("leah-chat", {
        body: { confirm_action: { id: action.id, decision } },
        headers: { "X-Leah-Session": session },
      });
      if (invokeError) throw new Error(await functionError(invokeError, "LEAH generation failed"));
      await applyReply(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "LEAH generation failed");
    } finally {
      setLoading(false);
    }
  };

  // A video keeps running at the provider; ask for its status every 5 seconds.
  const pendingVideoIds = messages.filter((m) => m.media?.kind === "video" && (m.media.status === "running" || m.media.status === "queued")).map((m) => m.media!.id).join(",");
  useEffect(() => {
    if (!pendingVideoIds || !session) return;
    const timer = window.setInterval(async () => {
      for (const id of pendingVideoIds.split(",")) {
        const { data } = await supabase.functions.invoke<MediaJob>("leah-chat", {
          body: { action: "media_status", id },
          headers: { "X-Leah-Session": session },
        });
        if (data?.id && data.status !== "running" && data.status !== "queued") {
          setMessages((current) => current.map((m) => (m.media?.id === data.id ? { ...m, media: { ...m.media, ...data } } : m)));
        }
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [pendingVideoIds, session]);

  const modes: { id: Mode; label: string; icon: typeof ImageIcon }[] = [
    { id: "text", label: tr("Text"), icon: MessageSquare },
    { id: "image", label: tr("Image"), icon: ImageIcon },
    { id: "video", label: tr("Video"), icon: Video },
    { id: "voice", label: tr("Voice"), icon: AudioLines },
  ];
  const placeholder = mode === "image" ? tr("Describe the image you want…")
    : mode === "video" ? tr("Describe the video scene (about 6 seconds)…")
    : mode === "voice" ? tr("Write the text LEAH should read aloud…")
    : tr("Write your request for LEAH…");

  const handleComposerKeyDown =(event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.ctrlKey && !event.shiftKey && !event.metaKey) {
      event.preventDefault();
      void send(event);
    }
  };

  return <DashboardLayout>
    {isAdmin && <WorkPanelPortal><LeahWorkPanel results={panelResults} onNote={addNote} latestText={latestText} attachmentNames={attachments.map((a) => a.name)} onAttach={attachAnnotation} workspaceId={workspace?.id} /></WorkPanelPortal>}
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 lg:h-[calc(100dvh-7rem)] lg:flex-row">
    {isAdmin && <LeahSidebar threads={threads} activeId={threadId} onOpen={(id) => void openThread(id)} onNew={newThread} onRename={renameThread} onDelete={deleteThread} onPin={pinThread} onArchive={archiveThread} onShare={shareThread} onDownload={downloadThread} />}
    <div className="flex min-w-0 flex-1 flex-col gap-4 lg:min-h-0">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Sparkles className="h-6 w-6 text-primary" />LEAH</h1>
          <p className="mt-1 text-sm text-muted-foreground">{tr("LEAH is orchestrated by the main Pulse AI for connections, files and controlled generation.")}</p>
        </div>
        {isAdmin && <div className="flex flex-wrap items-center justify-end gap-2">
          <Link to="/leah/studio" className="inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium hover:bg-muted"><LibraryBig className="h-4 w-4" />Studio</Link>
          <LeahCreateMenus onCreate={startOutput} onPickFiles={uploadFiles} />
        </div>}
      </div>
      {error && /entitlement (is not active|has expired)/i.test(error) && workspace?.id
        ? <LeahBillingCard workspaceId={workspace.id} reason={error} />
        : error && <Alert variant="destructive"><AlertTitle>LEAH</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {!initializing && user && !workspace?.id && <Card>
        <CardHeader><CardTitle>{tr("Choose a business")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {workspaces.length > 0 ? <select aria-label={tr("Choose the active business")} className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" defaultValue="" onChange={(event) => { if (event.target.value) switchWorkspace(event.target.value); }}>
            <option value="" disabled>{tr("Choose a business")}</option>
            {workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select> : <Link to="/managed-businesses" className="inline-flex rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">{tr("Add a business")}</Link>}
        </CardContent>
      </Card>}
      {!initializing && !isAdmin && <Card><CardHeader><CardTitle className="flex items-center gap-2"><Lock className="h-5 w-5" />{tr("LEAH is locked")}</CardTitle></CardHeader><CardContent className="text-sm text-muted-foreground">{tr("For regular users, LEAH will open only with an active paid plan. Rules and price will be set later. Admins and the Owner have free access.")}</CardContent></Card>}
      {isAdmin && <LeahScrollUpButton anchorRef={msgsRef} />}
      {isAdmin && <LeahSelectionBar containerRef={msgsRef} onAction={onSelectionAction} />}
      {isAdmin && <Card ref={chatRef} className="flex min-h-[60vh] flex-col lg:min-h-0 lg:flex-1"><CardHeader className="border-b"><CardTitle className="flex items-center gap-2"><Bot className="h-5 w-5" />LEAH Chat</CardTitle><p className="text-xs text-muted-foreground">{tr("You write the request. Pulse AI picks the provider and the model behind the scenes.")}</p></CardHeader><CardContent className="flex min-h-0 flex-1 flex-col gap-4 p-4"><div className="relative flex min-h-0 flex-1 flex-col rounded-lg border bg-muted/20"><LeahChatNavigator anchorRef={msgsRef} items={messages.flatMap((m, i) => m.role === "user" && m.content.trim() ? [{ index: i, text: m.content.replace(/\s+/g, " ").slice(0, 120) }] : [])} /><div ref={msgsRef} className="max-h-[60vh] flex-1 space-y-4 overflow-y-auto p-4 md:pr-10 lg:max-h-none">{messages.length === 0 && <div className="flex h-full min-h-40 items-center justify-center text-center text-sm text-muted-foreground">{tr("Write what you want LEAH to generate.")}</div>}{messages.map((message, index) => <div key={`${message.role}-${index}`} id={leahMessageId(index)} className={`flex scroll-mt-4 ${message.role === "user" ? "justify-end" : "justify-start"}`}><div className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-4 py-3 text-sm ${message.role === "user" ? "bg-primary text-primary-foreground" : "border bg-card"}`}>{message.media ? <MediaResult job={message.media} /> : message.content}{message.tools && message.tools.length > 0 && <div className="mt-2 border-t pt-2 text-[11px] text-muted-foreground">{message.tools.map((t, i) => <div key={i} className="flex items-center gap-1"><Plug className="h-3 w-3" />{t.connector} · {t.tool} · {t.status === "succeeded" ? tr("done") : t.status === "rejected" ? tr("rejected") : tr("failed")}</div>)}</div>}{message.role === "assistant" && message.tokens && <div className="mt-2 text-[10px] text-muted-foreground">{message.tokens.total.toLocaleString()} {tr("tokens")}</div>}</div></div>)}{pending && <div className="rounded-xl border border-amber-600/50 bg-amber-500/10 p-4 text-sm">
                <p className="flex items-center gap-2 font-medium"><ShieldAlert className="h-4 w-4 text-amber-500" />{tr("LEAH asks permission for an action")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{tr("This action may change or delete data in the plugin")} „{pending.connector_name}”. {tr("It will not run without your approval.")}</p>
                <p className="mt-2 text-xs"><span className="font-medium">{tr("Action:")}</span> {pending.tool_title || pending.tool_name}</p>
                {pending.description && <p className="mt-1 text-xs text-muted-foreground">{pending.description}</p>}
                <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-muted p-2 text-[11px]">{JSON.stringify(pending.arguments, null, 2).slice(0, 4000)}</pre>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" onClick={() => void decide("approve")} disabled={loading}><Check className="mr-1 h-4 w-4" />{tr("Approve")}</Button>
                  <Button size="sm" variant="outline" onClick={() => void decide("reject")} disabled={loading}><X className="mr-1 h-4 w-4" />{tr("Reject")}</Button>
                </div>
              </div>}{loading && <LeahWorkingIndicator label={tr("LEAH is working…")} />}</div></div><form onSubmit={send} className="shrink-0 rounded-xl border bg-card p-2 shadow-sm">
              <div className="relative flex items-center gap-2 border-b px-1 pb-2">
                <button type="button" onClick={() => { setModelMenuOpen((open) => !open); setToolMenuOpen(false); setEmojiMenuOpen(false); }} className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted" aria-expanded={modelMenuOpen}>
                  <Sparkles className="h-4 w-4 shrink-0 text-primary" />
                  <span className="truncate"><span className="block font-medium">{selectedProvider === "auto" ? tr("Auto") : (providers.find((provider) => provider.provider === selectedProvider)?.model || platformModels.find((m) => m.provider === selectedProvider)?.label || selectedProvider)}</span><span className="block text-[10px] text-muted-foreground">{selectedProvider === "auto" ? tr("Recommended · Pulse AI chooses") : providers.some((p) => p.provider === selectedProvider) ? tr("Your workspace key") : tr("Pulse AI platform")}</span></span>
                  <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${modelMenuOpen ? "rotate-180" : ""}`} />
                </button>
                {modelMenuOpen && <div className="absolute bottom-full left-0 z-30 mb-2 w-80 overflow-hidden rounded-xl border bg-card shadow-2xl">
                  <div className="border-b px-3 py-3 text-sm font-semibold">{tr("Select Model")}</div>
                  <div className="max-h-[60vh] overflow-y-auto p-1">
                    <button type="button" onClick={() => { setSelectedProvider("auto"); setModelMenuOpen(false); }} className={`flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left hover:bg-muted ${selectedProvider === "auto" ? "bg-primary/10" : ""}`}><Sparkles className="mt-0.5 h-4 w-4 text-primary" /><span><span className="flex items-center gap-2 text-sm font-medium">{tr("Auto")} <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">{tr("Recommended")}</span></span><span className="block text-xs text-muted-foreground">{tr("Always selects the best validated model")}</span></span></button>
                    {providers.map((provider) => <button key={provider.provider} type="button" onClick={() => { setSelectedProvider(provider.provider); setModelMenuOpen(false); }} className={`flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left hover:bg-muted ${selectedProvider === provider.provider ? "bg-primary/10" : ""}`}><Sparkles className="mt-0.5 h-4 w-4 text-orange-400" /><span><span className="block text-sm font-medium">{provider.model || provider.provider}</span><span className="block text-xs text-muted-foreground">{provider.provider} · {tr("your workspace key")}</span></span></button>)}
                    {platformModels.filter((m) => !providers.some((p) => p.provider === m.provider)).length > 0 && <div className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{tr("Pulse AI platform")}</div>}
                    {platformModels.filter((m) => !providers.some((p) => p.provider === m.provider)).map((m) => <button key={m.provider} type="button" onClick={() => { setSelectedProvider(m.provider); setModelMenuOpen(false); }} className={`flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left hover:bg-muted ${selectedProvider === m.provider ? "bg-primary/10" : ""}`}><Sparkles className="mt-0.5 h-4 w-4 text-sky-400" /><span><span className="block text-sm font-medium">{m.label}</span><span className="block text-xs text-muted-foreground">{m.model}</span></span></button>)}
                    <Link to="/leah/providers" onClick={() => setModelMenuOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-primary hover:bg-muted"><Plus className="h-4 w-4" />{tr("Connect another AI with an API key")}</Link>
                    
                  </div>
                </div>}
                <div className="ml-auto flex items-center gap-1">
                  <div className="relative">
                    <button type="button" onClick={() => { setToolMenuOpen((open) => !open); setModelMenuOpen(false); setEmojiMenuOpen(false); }} className={`flex h-9 w-9 items-center justify-center rounded-lg hover:bg-muted ${toolMenuOpen ? "bg-muted" : ""}`} aria-label={tr("Add tools")} aria-expanded={toolMenuOpen}><Plus className={`h-5 w-5 transition-transform ${toolMenuOpen ? "rotate-45" : ""}`} /></button>
                    {toolMenuOpen && <div className="absolute bottom-full right-0 z-30 mb-2 w-80 overflow-hidden rounded-xl border bg-card shadow-2xl"><div className="max-h-[min(60vh,28rem)] space-y-1 overflow-y-auto p-2">
                      <Link to="/sources?type=website" onClick={() => setToolMenuOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm hover:bg-muted"><Search className="h-4 w-4" /><span><span className="block font-medium">{tr("Web search")}</span><span className="block text-xs text-muted-foreground">{tr("Find real-time business information")}</span></span></Link>
                      <Link to="/deep-analytics" onClick={() => setToolMenuOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm hover:bg-muted"><BookOpen className="h-4 w-4" /><span><span className="block font-medium">{tr("Deep research")}</span><span className="block text-xs text-muted-foreground">{tr("Research with Pulse AI")}</span></span></Link>
                      <Link to="/media-studio" onClick={() => setToolMenuOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm hover:bg-muted"><PenLine className="h-4 w-4" /><span><span className="block font-medium">{tr("Sketch")}</span><span className="block text-xs text-muted-foreground">{tr("Draw and attach an image")}</span></span></Link>
                      <Link to="/media-studio" onClick={() => setToolMenuOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm hover:bg-muted"><Video className="h-4 w-4" /><span><span className="block font-medium">{tr("HeyGen")}</span><span className="block text-xs text-muted-foreground">{tr("Create AI videos and avatars")}</span></span></Link>
                      <Link to="/connections" onClick={() => setToolMenuOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm hover:bg-muted"><Sparkles className="h-4 w-4 text-cyan-400" /><span><span className="block font-medium">{tr("Canva")}</span><span className="block text-xs text-muted-foreground">{tr("Create, review, edit designs")}</span></span></Link>
                      <Link to="/connections" onClick={() => setToolMenuOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm hover:bg-muted"><Link2 className="h-4 w-4 text-emerald-400" /><span><span className="block font-medium">{tr("Supabase")}</span><span className="block text-xs text-muted-foreground">{tr("Manage and query databases")}</span></span></Link>
                      <Link to="/leah/providers" onClick={() => setToolMenuOpen(false)} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm hover:bg-muted"><Plug className="h-4 w-4" /><span><span className="block font-medium">{tr("Connect an AI with your own key")}</span><span className="block text-xs text-muted-foreground">{tr("Use your own provider account")}</span></span></Link>
                    </div></div>}
                  </div>
                  <button type="button" onClick={() => setEmojiMenuOpen((open) => !open)} className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-muted" aria-label={tr("Add emoji")}><Smile className="h-4 w-4" /></button>
                  {emojiMenuOpen && <div className="absolute bottom-full right-12 z-30 mb-2 grid w-56 grid-cols-8 gap-1 rounded-xl border bg-card p-2 shadow-2xl">{["😀","😂","😍","🔥","✅","🎉","👍","🙏","💡","🚀","❤️","⭐","📈","💬","🎯","🤝"].map((emoji) => <button key={emoji} type="button" onClick={() => insertEmoji(emoji)} className="rounded p-1.5 text-lg hover:bg-muted">{emoji}</button>)}</div>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1 px-1 pt-2" role="radiogroup" aria-label={tr("What LEAH creates")}>
                {modes.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)} className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${mode === id ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}><Icon className="h-3.5 w-3.5" />{label}</button>)}
                <LeahTokensPopup totals={tokenTotals} sessionToken={session} />
              </div>
              <Textarea ref={textareaRef} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={handleComposerKeyDown} placeholder={placeholder} className="min-h-20 resize-none border-0 px-2 py-3 shadow-none focus-visible:ring-0" disabled={loading || initializing || !session}/>
              <div className="flex items-center gap-1 border-t px-1 pt-2">
                <button type="button" onClick={() => wrapSelection("**", "**", tr("text"))} className="rounded p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={tr("Bold")}><Bold className="h-4 w-4" /></button>
                <button type="button" onClick={() => wrapSelection("<u>", "</u>", tr("text"))} className="rounded p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={tr("Underline")}><Underline className="h-4 w-4" /></button>
                <button type="button" onClick={() => wrapSelection("~~", "~~", tr("text"))} className="rounded p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={tr("Strikethrough")}><Strikethrough className="h-4 w-4" /></button>
                <button type="button" onClick={() => wrapSelection("[", "](https://)", tr("text"))} className="rounded p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={tr("Insert link")}><Link2 className="h-4 w-4" /></button>
                {attachments.length > 0 && <span className="ml-2 text-xs text-muted-foreground">{attachments.length} {attachments.length === 1 ? tr("file ready") : tr("files ready")}</span>}
                <Button aria-label={tr("Send")} type="submit" size="icon" className="ml-auto h-10 w-10 shrink-0" disabled={loading || initializing || !input.trim() || !session}><Send className="h-4 w-4" /></Button>
              </div>
            </form></CardContent></Card>}
    </div>
    </div>
  </DashboardLayout>;
}