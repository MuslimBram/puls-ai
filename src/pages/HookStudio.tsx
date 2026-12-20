import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Copy, Loader2, Lock, Sparkles, Trash2 } from "lucide-react";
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

type Mode = "hooks" | "calendar" | "competitor";
type Hook = { text: string; formula: string; why: string };
type Day = { day: number; category: string; subniche: string; hook: string; script: string; visual_notes: string; cta: string };
type Rewrite = { text: string; angle: string };
type Output = { hooks?: Hook[]; days?: Day[]; analysis?: string; rewrites?: Rewrite[] };
type Generation = { id: string; mode: Mode; language: string; input: Record<string, unknown>; output: Output; created_at: string };

const table = () => (supabase as unknown as SupabaseClient).from("hook_studio_generations");
const KNOWN_ERRORS = ["niche_required", "competitor_required", "daily_limit", "rate_limited", "ai_credits"];

function asText(g: Generation): string {
  const o = g.output;
  if (g.mode === "hooks") return (o.hooks ?? []).map((h, i) => `${i + 1}. ${h.text}`).join("\n");
  if (g.mode === "calendar")
    return (o.days ?? []).map((d) => `#${d.day} [${d.category} · ${d.subniche}]\nHOOK: ${d.hook}\n${d.script}\nCTA: ${d.cta}`).join("\n\n");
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
      const input = { niche, topic, story, tone, subniches: subniches.filter((s) => s.trim()), competitor };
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
        {m !== "competitor" && field(`story-${m}`, t("hookStudio.fields.story"), story, setStory, t("hookStudio.fields.storyPh"), true)}
        {m === "calendar" && field("tone", t("hookStudio.fields.tone"), tone, setTone, t("hookStudio.fields.tonePh"))}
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
          (o.hooks ?? []).map((h, i) => (
            <Card key={i}>
              <CardContent className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <Badge variant="secondary">{h.formula}</Badge>
                  <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => copy(h.text)} aria-label={t("hookStudio.copy")}>
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <p className="font-semibold">{h.text}</p>
                <p className="text-xs text-muted-foreground"><span className="font-medium">{t("hookStudio.why")}:</span> {h.why}</p>
              </CardContent>
            </Card>
          ))}
        {g.mode === "calendar" &&
          (o.days ?? []).map((d) => (
            <Card key={d.day}>
              <CardContent className="space-y-2 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge>{t("hookStudio.day")} {d.day}</Badge>
                  <Badge variant="secondary">{t(`hookStudio.categories.${d.category}`, d.category)}</Badge>
                  <Badge variant="outline">{d.subniche}</Badge>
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

        <Tabs value={mode} onValueChange={(v) => setMode(v as Mode | "history")}>
          <TabsList className="flex-wrap">
            <TabsTrigger value="hooks">{t("hookStudio.tabs.hooks")}</TabsTrigger>
            <TabsTrigger value="calendar">{t("hookStudio.tabs.calendar")}</TabsTrigger>
            <TabsTrigger value="competitor">{t("hookStudio.tabs.competitor")}</TabsTrigger>
            <TabsTrigger value="history">{t("hookStudio.tabs.history")}</TabsTrigger>
          </TabsList>

          {(["hooks", "calendar", "competitor"] as Mode[]).map((m) => (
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
