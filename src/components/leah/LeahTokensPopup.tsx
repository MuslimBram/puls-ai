import { useState } from "react";
import { Coins } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTr } from "@/lib/uiSq";
import { monthFromSummary, type MonthTokens } from "@/lib/leahTokens";

export type TokenTotals = { input: number; output: number; total: number };

const fmt = (n: number) => n.toLocaleString();
const compact = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

/** A button that shows the tokens spent in this session; opening it shows the month's use and what is left. */
export function LeahTokensPopup({ totals, sessionToken }: { totals: TokenTotals; sessionToken: string | null }) {
  const tr = useTr();
  const [month, setMonth] = useState<MonthTokens>(null);
  const [state, setState] = useState<"idle" | "loading" | "missing">("idle");

  const load = async () => {
    if (!sessionToken) { setState("missing"); return; }
    setState("loading");
    const { data, error } = await supabase.functions.invoke<{ usage?: Record<string, unknown> }>("leah-account", {
      body: { action: "usage.summary" }, headers: { "X-Leah-Session": sessionToken },
    });
    const parsed = error ? null : monthFromSummary(data?.usage);
    setMonth(parsed);
    setState(parsed ? "idle" : "missing");
  };

  const row = "flex items-center justify-between gap-6 py-1";
  return (
    <Popover onOpenChange={(open) => { if (open) void load(); }}>
      <PopoverTrigger asChild>
        <button type="button" className="ml-2 flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs text-muted-foreground hover:bg-muted" aria-label={tr("Token usage")}>
          <Coins className="h-3.5 w-3.5" />
          <span className="tabular-nums">{compact(totals.total)}</span> {tr("tokens")}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 text-sm">
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tr("This session")}</h3>
        <div className={row}><span>{tr("Input")}</span><span className="tabular-nums">{fmt(totals.input)}</span></div>
        <div className={row}><span>{tr("Output")}</span><span className="tabular-nums">{fmt(totals.output)}</span></div>
        <div className={`${row} font-medium`}><span>{tr("Total")}</span><span className="tabular-nums">{fmt(totals.total)}</span></div>
        <h3 className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tr("This month")}</h3>
        {state === "loading" && <p className="text-xs text-muted-foreground">{tr("Loading…")}</p>}
        {state === "missing" && <p className="text-xs text-muted-foreground">{tr("The monthly allowance is not available for this account.")}</p>}
        {month && state === "idle" && <>
          <div className={row}><span>{tr("Used")}</span><span className="tabular-nums">{fmt(month.used)}</span></div>
          {month.included !== null && <>
            <div className={row}><span>{tr("Included")}</span><span className="tabular-nums">{fmt(month.included)}</span></div>
            <div className={`${row} font-medium`}><span>{tr("Remaining")}</span><span className="tabular-nums">{fmt(Math.max(0, month.included - month.used))}</span></div>
          </>}
        </>}
        <p className="mt-3 text-[11px] text-muted-foreground">{tr("Tokens are counted when the answer is complete; the provider reports them.")}</p>
      </PopoverContent>
    </Popover>
  );
}
