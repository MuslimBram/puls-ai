import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Copy, FileText, Loader2, Lock, Mic, Sparkles, Star, Trash2 } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

type Mode = "hooks" | "calendar" | "competitor" | "script";
type Hook = { text: string; formula: string; why: string };
type Day = { day: number; category: string; subniche: string; hook: string; script: string; visual_notes: string; cta: string; comment_keyword?: string };
type Parts = { hook: string; clarify: string; proof: string; twist: string; cta: string };
type Rewrite = { text: string; angle: string };
type Output = {
  hooks?: Hook[]; top3?: { index: number; reason: string }[]; days?: Day[]; analysis?: string; rewrites?: Rewrite[];
  parts?: Parts; full?: string; short?: string;
};
type Generation = { id: string; mode: Mode; language: string; input: Record<string, unknown>; output: Output; created_at: string };

const table = () => (supabase as unknown as SupabaseClient).from("hook_studio_generations");
const KNOWN_ERRORS = ["niche_required", "competitor_required", "hook_required", "daily_limit", "rate_limited", "ai_credits"];
const PART_KEYS: (keyof Parts)[] = ["hook", "clarify", "proof", "twist", "cta"];
const VOICE_KEY = "hook-studio-voice";

function loadVoice(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(VOICE_KEY) ?? "[]");
    return Array.isArray(v) ? [0, 1, 2].map((i) => (typeof v[i] === "string" ? v[i] : "")) : ["", "", ""];
  } catch {
    return ["", "", ""];
  }
}

function asText(g: Generation): string {
  const o = g.output;
  if (g.mode === "hooks") return (o.hooks ?? []).map((h, i) => `${i + 1}. ${h.text}`).join("\n");
  if (g.mode === "calendar")
    return (o.days ?? []).map((d) => `#${d.day} [${d.category} · ${d.subniche}]\nHOOK: ${d.hook}\n${d.script}\nCTA: ${d.cta}${d.comment_keyword ? ` (${d.comment_keyword})` : ""}`).join("\n\n");
  if (g.mode === "script") return [o.full ?? "", o.short ? `\n---\n${o.short}` : ""].join("");
  return [o.analysis ?? "", ...(o.rewrites ?? []).map((r, i) => `${i + 1}. ${r.text}`)].join("\n");
}

export default function HookStudio() {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const qc = useQueryClient();
  const language = i18n.language?.startsWith("sq") ? "sq" : "en";

  const [mode, setMode] = useState<Mode | "history">("hooks");
  const [niche, setNiche] = useState("");
  const [topic, setTopic] = useState("");
  const [story, setStory] = useState("");
  const [tone, setTone] = useState("");
  const [subniches, setSubniches] = useState(["", "", "", "", ""]);
  const [competitor, setCompetitor] = useState("");
  const [scriptHook, setScriptHook] = useState("");
  const [keyword, setKeyword] = useState("");
  const [leadMagnet, setLeadMagnet] = useState("");
  const [voice, setVoice] = useState<string[]>(loadVoice);
  const voiceCount = voice.filter((v) => v.trim().length >= 20).length;

  useEffect(() => {
    try { localStorage.setItem(VOICE_KEY, JSON.stringify(voice)); } catch { /* storage unavailable */ }
  }, [voice]);
  const [results, setResults] = useState<Partial<Record<Mode, Generation>>>({});
  const [remaining, setRemaining] = useState<number | null>(null);

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast({ title: t("hookStudio.copied") });
  };

  const history = useQuery({
    queryKey: ["hook-studio-history"],
    queryFn: async () => {
      const { data, error } = await table()
        .select("id, mode, language, input, output, created_at")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as Generation[];
    },
  });

  const generate = useMutation({
    mutationFn: async (m: Mode) => {
      const input = {
        niche, topic, story, tone, subniches: subniches.filter((s) => s.trim()), competitor,
        hook: scriptHook, keyword, lead_magnet: leadMagnet, voice: voice.filter((v) => v.trim().length >= 20),
      };
      // Hook Studio runs inside ai-router (the multi-provider failover router).
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("generic");
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-router`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ hook_studio: true, mode: m, language, input }),
      });
      const data = await res.json().catch(() => ({})) as { error?: string; generation?: Generation; remaining?: number };
      if (!res.ok || data.error || !data.generation) {
        const code = data.error;
        throw new Error(code && KNOWN_ERRORS.includes(code) ? code : "generic");
      }
      return data as { generation: Generation; remaining: number };
    },
    onSuccess: (data) => {
      setResults((r) => ({ ...r, [data.generation.mode]: data.generation }));
      setRemaining(data.remaining);
      qc.invalidateQueries({ queryKey: ["hook-studio-history"] });
    },
    onError: (e: Error) => toast({ title: t(`hookStudio.errors.${e.message}`), variant: "destructive" }),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await table().delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hook-studio-history"] }),
  });

  const field = (id: string, label: string, value: string, set: (v: string) => void, ph: string, area = false) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {area ? (
        <Textarea id={id} value={value} onChange={(e) => set(e.target.value)} placeholder={ph} rows={3} maxLength={1200} />
      ) : (
        <Input id={id} value={value} onChange={(e) => set(e.target.value)} placeholder={ph} maxLength={300} />
      )}
    </div>
  );

  const form = (m: Mode) => (
    <Card>
      <CardContent className="space-y-4 p-5">
        {field(`niche-${m}`, t("hookStudio.fields.niche"), niche, setNiche, t("hookStudio.fields.nichePh"))}
        {m === "hooks" && field("topic", t("hookStudio.fields.topic"), topic, setTopic, t("hookStudio.fields.topicPh"))}
        {m === "calendar" && (
          <div className="space-y-1.5">
            <Label>{t("hookStudio.fields.subniches")}</Label>
            {subniches.map((s, i) => (
              <Input
                key={i}
                value={s}
                maxLength={80}
                placeholder={`${t("hookStudio.fields.subnichePh")} ${i + 1}`}
                onChange={(e) => setSubniches((all) => all.map((v, j) => (j === i ? e.target.value : v)))}
              />
            ))}
          </div>
        )}
        {m === "competitor" && field("competitor", t("hookStudio.fields.competitor"), competitor, setCompetitor, t("hookStudio.fields.competitorPh"), true)}
        {m === "script" && (
          <>
            {field("script-hook", t("hookStudio.fields.hook"), scriptHook, setScriptHook, t("hookStudio.fields.hookPh"), true)}
            {field("keyword", t("hookStudio.fields.keyword"), keyword, (v) => setKeyword(v.replace(/\s+/g, "").toUpperCase().slice(0, 30)), t("hookStudio.fields.keywordPh"))}
            {field("lead-magnet", t("hookStudio.fields.leadMagnet"), leadMagnet, setLeadMagnet, t("hookStudio.fields.leadMagnetPh"))}
          </>
        )}
        {m !== "competitor" && field(`story-${m}`, t("hookStudio.fields.story"), story, setStory, t("hookStudio.fields.storyPh"), true)}
        {(m === "calendar" || m === "script") && field(`tone-${m}`, t("hookStudio.fields.tone"), tone, setTone, t("hookStudio.fields.tonePh"))}
        {voiceCount > 0 && (
          <p className="flex items-center gap-1.5 text-xs text-primary"><Mic className="h-3.5 w-3.5" />{t("hookStudio.voice.active", { count: voiceCount })}</p>
        )}
        <Button className="w-full" disabled={generate.isPending} onClick={() => generate.mutate(m)}>
          {generate.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
          {generate.isPending ? t("hookStudio.generating") : t("hookStudio.generate")}
        </Button>
        {remaining !== null && <p className="text-center text-xs text-muted-foreground">{t("hookStudio.remaining", { count: remaining })}</p>}
      </CardContent>
    </Card>
  );

  const resultView = (g?: Generation) => {
    if (!g) return <p className="py-16 text-center text-sm text-muted-foreground">{t("hookStudio.empty")}</p>;
    const o = g.output;
    return (
      <div className="space-y-3">
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={() => copy(asText(g))}>
            <Copy className="mr-1.5 h-3.5 w-3.5" />
            {t("hookStudio.copyAll")}
          </Button>
        </div>
        {g.mode === "hooks" &&
          (o.hooks ?? [])
            .map((h, i) => ({ h, i, top: (o.top3 ?? []).find((x) => x.index === i + 1) }))
            .sort((a, b) => Number(!!b.top) - Number(!!a.top))
            .map(({ h, i, top }) => (
            <Card key={i} className={top ? "border-primary" : undefined}>
              <CardContent className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {top && <Badge className="gap-1"><Star className="h-3 w-3" />{t("hookStudio.top3")}</Badge>}
                    <Badge variant="secondary">{h.formula}</Badge>
                  </div>
                  <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => copy(h.text)} aria-label={t("hookStudio.copy")}>
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <p className="font-semibold">{h.text}</p>
                <p className="text-xs text-muted-foreground"><span className="font-medium">{t("hookStudio.why")}:</span> {top?.reason || h.why}</p>
                <Button size="sm" variant="outline" onClick={() => { setScriptHook(h.text); setMode("script"); }}>
                  <FileText className="mr-1.5 h-3.5 w-3.5" />{t("hookStudio.makeScript")}
                </Button>
              </CardContent>
            </Card>
          ))}
        {g.mode === "script" && o.parts && (
          <>
            <Card>
              <CardContent className="space-y-3 p-4">
                {PART_KEYS.map((k) => (
                  <div key={k}>
                    <p className="text-xs font-semibold uppercase text-primary">{t(`hookStudio.parts.${k}`)}</p>
                    <p className="text-sm">{o.parts?.[k]}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
            {([["full", o.full], ["short", o.short]] as const).map(([k, text]) => text ? (
              <Card key={k}>
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-center justify-between">
                    <Badge variant="secondary">{t(`hookStudio.scriptVersions.${k}`)}</Badge>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => copy(text)} aria-label={t("hookStudio.copy")}>
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <p className="whitespace-pre-line text-sm">{text}</p>
                  <p className="text-xs text-muted-foreground">{t("hookStudio.words", { count: text.trim().split(/\s+/).length })}</p>
                </CardContent>
              </Card>
            ) : null)}
          </>
        )}
        {g.mode === "calendar" &&
          (o.days ?? []).map((d) => (
            <Card key={d.day}>
              <CardContent className="space-y-2 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge>{t("hookStudio.day")} {d.day}</Badge>
                  <Badge variant="secondary">{t(`hookStudio.categories.${d.category}`, d.category)}</Badge>
                  <Badge variant="outline">{d.subniche}</Badge>
                  {d.comment_keyword && <Badge variant="outline" className="border-primary text-primary">💬 {d.comment_keyword}</Badge>}
                  <Button size="icon" variant="ghost" className="ml-auto h-7 w-7" onClick={() => copy(`${d.hook}\n\n${d.script}\n\nCTA: ${d.cta}`)} aria-label={t("hookStudio.copy")}>
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <p className="font-semibold">{d.hook}</p>
                <p className="whitespace-pre-line text-sm">{d.script}</p>
                <p className="text-xs text-muted-foreground"><span className="font-medium">{t("hookStudio.visual")}:</span> {d.visual_notes}</p>
                <p className="text-sm font-medium">CTA: {d.cta}</p>
              </CardContent>
            </Card>
          ))}
        {g.mode === "competitor" && (
          <>
            <Card>
              <CardContent className="p-4 text-sm">
                <span className="font-medium">{t("hookStudio.analysis")}:</span> {o.analysis}
              </CardContent>
            </Card>
            {(o.rewrites ?? []).map((r, i) => (
              <Card key={i}>
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <Badge variant="secondary">{r.angle}</Badge>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => copy(r.text)} aria-label={t("hookStudio.copy")}>
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <p className="font-semibold">{r.text}</p>
                </CardContent>
              </Card>
            ))}
          </>
        )}
      </div>
    );
  };

  return (
    <DashboardLayout>
      <div className="space-y-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Sparkles className="h-6 w-6 text-primary" />
            {t("hookStudio.name")}
            <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">{t("badge.free", "Falas")}</Badge>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("hookStudio.tagline")}</p>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="h-3.5 w-3.5" />
            {t("hookStudio.privacyNote")}
          </p>
        </div>

        <details className="rounded-lg border bg-card p-4">
          <summary className="flex cursor-pointer items-center gap-2 font-medium">
            <Mic className="h-4 w-4 text-primary" />{t("hookStudio.voice.title")}
            {voiceCount > 0 && <Badge variant="secondary">{voiceCount}/3</Badge>}
          </summary>
          <p className="mt-2 text-sm text-muted-foreground">{t("hookStudio.voice.desc")}</p>
          <div className="mt-3 grid gap-2 md:grid-cols-3">
            {voice.map((v, i) => (
              <Textarea key={i} value={v} rows={4} maxLength={1500} placeholder={`${t("hookStudio.voice.samplePh")} ${i + 1}`}
                onChange={(e) => setVoice((all) => all.map((x, j) => (j === i ? e.target.value : x)))} />
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{t("hookStudio.voice.privacy")}</p>
        </details>

        <Tabs value={mode} onValueChange={(v) => setMode(v as Mode | "history")}>
          <TabsList className="flex-wrap">
            <TabsTrigger value="hooks">{t("hookStudio.tabs.hooks")}</TabsTrigger>
            <TabsTrigger value="script">{t("hookStudio.tabs.script")}</TabsTrigger>
            <TabsTrigger value="calendar">{t("hookStudio.tabs.calendar")}</TabsTrigger>
            <TabsTrigger value="competitor">{t("hookStudio.tabs.competitor")}</TabsTrigger>
            <TabsTrigger value="history">{t("hookStudio.tabs.history")}</TabsTrigger>
          </TabsList>

          {(["hooks", "script", "calendar", "competitor"] as Mode[]).map((m) => (
            <TabsContent key={m} value={m}>
              <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
                <div>{form(m)}</div>
                <div>{resultView(results[m])}</div>
              </div>
            </TabsContent>
          ))}

          <TabsContent value="history">
            {history.isLoading ? (
              <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-muted-foreground" />
            ) : !history.data?.length ? (
              <p className="py-16 text-center text-sm text-muted-foreground">{t("hookStudio.historyEmpty")}</p>
            ) : (
              <div className="space-y-3">
                {history.data.map((g) => (
                  <Card key={g.id}>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 p-4 pb-2">
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <Badge variant="secondary">{t(`hookStudio.tabs.${g.mode}`)}</Badge>
                        {String(g.input?.niche ?? "")}
                        <span className="text-xs font-normal text-muted-foreground">{new Date(g.created_at).toLocaleString()}</span>
                      </CardTitle>
                      <div className="flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => { setResults((r) => ({ ...r, [g.mode]: g })); setMode(g.mode); }}>
                          {t("hookStudio.open")}
                        </Button>
                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => copy(asText(g))} aria-label={t("hookStudio.copy")}>
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => remove.mutate(g.id)} aria-label={t("hookStudio.delete")}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </CardHeader>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  );
}
