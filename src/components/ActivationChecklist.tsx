import { Link } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { CheckCircle2, Circle, Rocket, ArrowRight, Clock, X, PartyPopper, Sparkles, AlertTriangle } from "lucide-react";
import { useActivation } from "@/hooks/useActivation";
import { useHealthScores } from "@/hooks/useBusinessInsights";
import { healthFixes } from "@/lib/healthFixes";
import { useSq, useTr } from "@/lib/uiSq";

export const ActivationChecklist = () => {
  const { steps, completed, total, percent, nextStep, isComplete, isDismissed, dismiss, reopen, isLoading } = useActivation();
  const { latest, isLoading: healthLoading } = useHealthScores();
  const sq = useSq();
  const tr = useTr();
  const L = (en: string, al: string) => (sq ? al : en);

  if (isLoading) return null;

  if (isDismissed) {
    return (
      <button
        onClick={() => reopen.mutate()}
        className="w-full flex items-center justify-between rounded-lg border border-border/60 bg-muted/30 px-4 py-2 text-xs text-muted-foreground hover:bg-muted/50 transition"
      >
        <span className="flex items-center gap-2"><Rocket className="h-3.5 w-3.5" /> {L("Activation", "Aktivizimi")}: {completed}/{total} {L("steps", "hapa")}</span>
        <span className="text-primary">{L("Show checklist →", "Shfaq listën →")}</span>
      </button>
    );
  }

  if (isComplete) {
    if (healthLoading) return null;
    const score = latest?.overall_score ?? null;
    const fixes = healthFixes(latest, sq);

    // Aktivizuar, por shëndeti nën 60: mos festo, trego çfarë duhet ndrequr.
    if (score !== null && score < 60) {
      return (
        <Card className="border-yellow-500/40 bg-yellow-500/5">
          <CardContent className="py-5 space-y-3">
            <div className="flex items-start gap-4">
              <div className="rounded-full bg-yellow-500/15 p-3"><AlertTriangle className="h-6 w-6 text-yellow-600" /></div>
              <div className="flex-1">
                <h3 className="font-bold text-foreground">
                  {L(
                    `Workspace activated, but ${fixes.length} ${fixes.length === 1 ? "thing needs" : "things need"} fixing`,
                    `Biznesi u aktivizua, por ${fixes.length} ${fixes.length === 1 ? "gjë duhet ndrequr" : "gjëra duhen ndrequr"}`,
                  )}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {L(`Business Health is ${score}/100.`, `Shëndeti i biznesit është ${score}/100.`)}
                </p>
              </div>
              <Button aria-label={L("Close", "Mbyll")} size="icon" variant="ghost" className="h-7 w-7" onClick={() => dismiss.mutate()}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {fixes.map((f) => (
                <li key={f.key}>
                  <Link to={f.href} className="flex items-center justify-between gap-2 rounded-md border border-border bg-background/60 px-3 py-2 text-sm hover:bg-muted/40">
                    <span className="min-w-0">
                      <span className="font-medium text-foreground">{f.label}</span>
                      <span className="text-muted-foreground"> · {f.score}/100</span>
                      <span className="block truncate text-xs text-muted-foreground">{f.action}</span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-primary" />
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      );
    }

    return (
      <Card className="border-primary/30 bg-gradient-to-br from-primary/10 via-background to-accent/5 sticky top-0 z-10">
        <CardContent className="py-5 flex items-center gap-4">
          <div className="rounded-full bg-primary/15 p-3"><PartyPopper className="h-6 w-6 text-primary" /></div>
          <div className="flex-1">
            <h3 className="font-bold text-foreground">{L("You're fully activated! 🎉", "Biznesi është aktivizuar plotësisht! 🎉")}</h3>
            <p className="text-xs text-muted-foreground">
              {L("Your workspace is set up. Time to scale — explore Analytics and Automations.", "Biznesi është gati. Vazhdoni me Analitikën dhe Automatizimet.")}
            </p>
          </div>
          <Link to="/analytics"><Button size="sm" variant="outline">{L("View analytics", "Shiko analitikën")}</Button></Link>
          <Button aria-label={L("Close", "Mbyll")} size="icon" variant="ghost" className="h-7 w-7" onClick={() => dismiss.mutate()}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-primary/30 bg-gradient-to-br from-primary/5 via-background to-accent/5 shadow-sm">
      <CardContent className="p-5 space-y-4">
        {/* Header */}
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-primary/15 p-2.5"><Rocket className="h-5 w-5 text-primary" /></div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-base text-foreground">{L("Get to your first lead in 10 minutes", "Arrini lead-in e parë për 10 minuta")}</h3>
              <div className="flex items-center gap-2">
                <Badge variant="secondary" className="text-xs">{completed}/{total}</Badge>
                <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => dismiss.mutate()} title={L("Hide for now", "Fshihe tani")}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <Progress value={percent} className="h-2 flex-1" />
              <span className="text-xs font-medium text-muted-foreground tabular-nums">{percent}%</span>
            </div>
          </div>
        </div>

        {/* Next step CTA */}
        {nextStep && (
          <Link
            to={nextStep.href}
            className="flex items-center gap-3 rounded-lg border border-primary/30 bg-primary/10 p-3 hover:bg-primary/15 transition group"
          >
            <Sparkles className="h-4 w-4 text-primary shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-xs uppercase tracking-wide text-primary font-semibold">{L("Next up", "Hapi tjetër")}</p>
              <p className="text-sm font-medium text-foreground truncate">{tr(nextStep.label)}</p>
              <p className="text-xs text-muted-foreground truncate">{tr(nextStep.description)}</p>
            </div>
            <Badge variant="outline" className="gap-1 text-[10px] shrink-0">
              <Clock className="h-3 w-3" /> {nextStep.estMinutes} min
            </Badge>
            <Button size="sm" className="shrink-0 gap-1">
              {tr(nextStep.cta)} <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-0.5 transition-transform" />
            </Button>
          </Link>
        )}

        {/* All steps */}
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {steps.map((s) => (
            <li key={s.key}>
              <Link
                to={s.href}
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition ${
                  s.completed
                    ? "text-muted-foreground line-through opacity-70"
                    : "text-foreground hover:bg-muted/40"
                }`}
              >
                {s.completed
                  ? <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                  : <Circle className="h-4 w-4 text-muted-foreground/50 shrink-0" />}
                <span className="flex-1 truncate">{tr(s.label)}</span>
                {!s.completed && (
                  <span className="text-[10px] text-muted-foreground">{s.estMinutes}m</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
};
