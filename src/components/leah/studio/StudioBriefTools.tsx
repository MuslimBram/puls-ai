import { useEffect, useState, type RefObject } from "react";
import { Link } from "react-router-dom";
import { BookOpen, Bold, ChevronDown, Link2, PenLine, Plug, Plus, Search, Sparkles, Strikethrough, Underline, Video } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useTr } from "@/lib/uiSq";

export type StudioProvider = { provider: string; model: string | null; validation_status?: string };
type PlatformModel = { provider: string; model: string; label: string };
const iconButton = "rounded p-2 text-muted-foreground hover:bg-muted hover:text-foreground";

/** Choose which AI prepares the draft: Auto, the workspace's own key, or a Pulse AI platform model. */
export function StudioModelPicker({ session, providers, value, onChange }: { session: string; providers: StudioProvider[]; value: string; onChange: (provider: string) => void }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [platform, setPlatform] = useState<PlatformModel[]>([]);
  // The platform models are fetched only when the menu is first opened.
  useEffect(() => {
    if (!session || !open || platform.length) return;
    let live = true;
    void supabase.functions.invoke<{ platform?: PlatformModel[] }>("leah-chat", { body: { action: "models" }, headers: { "X-Leah-Session": session } })
      .then(({ data }) => { if (live) setPlatform(data?.platform ?? []); });
    return () => { live = false; };
  }, [session, open, platform.length]);
  const own = providers.find((p) => p.provider === value);
  const shared = platform.find((m) => m.provider === value);
  const name = value === "auto" ? "Auto" : own?.model || shared?.label || value;
  const note = value === "auto" ? tr("Recommended · Pulse AI chooses") : own ? tr("Your workspace key") : tr("Pulse AI platform");
  const choose = (provider: string) => { onChange(provider); setOpen(false); };
  return (
    <div className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-xs hover:bg-muted">
        <Sparkles className="size-4 shrink-0 text-primary" />
        <span><span className="block font-medium">{name}</span><span className="block text-[10px] text-muted-foreground">{note}</span></span>
        <ChevronDown className={`size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="absolute left-0 top-full z-30 mt-2 w-80 overflow-hidden rounded-xl border bg-card shadow-2xl">
        <div className="border-b px-3 py-3 text-sm font-semibold">{tr("Choose the model")}</div>
        <div className="max-h-[50vh] overflow-y-auto p-1">
          <button type="button" onClick={() => choose("auto")} className={`flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left hover:bg-muted ${value === "auto" ? "bg-primary/10" : ""}`}><Sparkles className="mt-0.5 size-4 text-primary" /><span><span className="block text-sm font-medium">{tr("Auto · recommended")}</span><span className="block text-xs text-muted-foreground">{tr("Always picks the best validated model")}</span></span></button>
          {providers.map((p) => <button key={p.provider} type="button" onClick={() => choose(p.provider)} className={`flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left hover:bg-muted ${value === p.provider ? "bg-primary/10" : ""}`}><Sparkles className="mt-0.5 size-4 text-orange-400" /><span><span className="block text-sm font-medium">{p.model || p.provider}</span><span className="block text-xs text-muted-foreground">{p.provider} · {tr("your key")}</span></span></button>)}
          {platform.filter((m) => !providers.some((p) => p.provider === m.provider)).map((m) => <button key={m.provider} type="button" onClick={() => choose(m.provider)} className={`flex w-full items-start gap-3 rounded-lg px-3 py-3 text-left hover:bg-muted ${value === m.provider ? "bg-primary/10" : ""}`}><Sparkles className="mt-0.5 size-4 text-sky-400" /><span><span className="block text-sm font-medium">{m.label}</span><span className="block text-xs text-muted-foreground">{m.model}</span></span></button>)}
          <Link to="/leah/providers" className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-primary hover:bg-muted"><Plus className="size-4" />{tr("Connect another AI with an API key")}</Link>
        </div>
      </div>}
    </div>
  );
}

/** Bold, underline, strike and link marks around the selected words of the brief. */
export function StudioFormatBar({ textareaRef, value, onChange }: { textareaRef: RefObject<HTMLTextAreaElement>; value: string; onChange: (value: string) => void }) {
  const tr = useTr();
  const wrap = (prefix: string, suffix: string) => {
    const element = textareaRef.current;
    const start = element?.selectionStart ?? value.length;
    const end = element?.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || "teksti";
    onChange(value.slice(0, start) + prefix + selected + suffix + value.slice(end));
    requestAnimationFrame(() => {
      element?.focus();
      const cursor = start + prefix.length + selected.length + suffix.length;
      element?.setSelectionRange(cursor, cursor);
    });
  };
  return (
    <div className="flex items-center gap-1" role="toolbar" aria-label={tr("Description formatting")}>
      <button type="button" className={iconButton} onClick={() => wrap("**", "**")} aria-label={tr("Bold")}><Bold className="size-4" /></button>
      <button type="button" className={iconButton} onClick={() => wrap("<u>", "</u>")} aria-label={tr("Underline")}><Underline className="size-4" /></button>
      <button type="button" className={iconButton} onClick={() => wrap("~~", "~~")} aria-label={tr("Strikethrough")}><Strikethrough className="size-4" /></button>
      <button type="button" className={iconButton} onClick={() => wrap("[", "](https://)")} aria-label={tr("Insert link")}><Link2 className="size-4" /></button>
    </div>
  );
}

const TOOLS = [
  { to: "/sources?type=website", icon: Search, title: "Web search", text: "Find real-time business information" },
  { to: "/deep-analytics", icon: BookOpen, title: "Deep research", text: "Research with Pulse AI" },
  { to: "/media-studio", icon: PenLine, title: "Sketch", text: "Draw and attach an image" },
  { to: "/media-studio", icon: Video, title: "HeyGen", text: "Create AI videos and avatars" },
  { to: "/connections", icon: Sparkles, title: "Canva", text: "Create, review and edit designs" },
  { to: "/connections", icon: Link2, title: "Supabase", text: "Manage and query databases" },
  { to: "/leah/providers", icon: Plug, title: "Connect an AI with your own key", text: "Use your own provider account" },
];

/** The same "+" tools as in the chat, as a small menu of links (opening one leaves Studio; the work is saved first). */
export function StudioToolsMenu({ onLeave }: { onLeave?: () => void }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" aria-expanded={open} aria-label={tr("Add tools")} onClick={() => setOpen((v) => !v)} className="flex size-8 items-center justify-center rounded-lg border hover:bg-muted"><Plus className={`size-4 transition-transform ${open ? "rotate-45" : ""}`} /></button>
      {open && <div className="absolute left-0 top-full z-30 mt-2 w-72 overflow-hidden rounded-xl border bg-card p-1 shadow-2xl">
        {TOOLS.map(({ to, icon: Icon, title, text }) => <Link key={title} to={to} onClick={() => { setOpen(false); onLeave?.(); }} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-muted"><Icon className="size-4 shrink-0" /><span><span className="block font-medium">{tr(title)}</span><span className="block text-xs text-muted-foreground">{tr(text)}</span></span></Link>)}
      </div>}
    </div>
  );
}
