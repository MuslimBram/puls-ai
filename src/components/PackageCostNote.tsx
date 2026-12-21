import { useTranslation } from "react-i18next";
import { formatALL } from "@/lib/currency";
import { DAYS_PER_MONTH, UNIT_COST_USD, USD_TO_ALL, packageMonthlyCost, type UsageLimits } from "@/lib/packageCosts";

const all = (n: number) => formatALL(Math.round(n));

/** Llogaritja e kostove mujore që Pulse AI paguan për një paketë dhe shuma që mbahet kur anulohet. */
export function PackageCostNote({ limits, planName, compact = false }: { limits: UsageLimits; planName?: string; compact?: boolean }) {
  const { t } = useTranslation();
  const cost = packageMonthlyCost(limits);

  if (cost.monthlyAll === null) {
    return <p className="text-xs text-muted-foreground">{t("packageCosts.custom")}</p>;
  }
  if (compact) {
    return <p className="text-xs text-muted-foreground">{t("packageCosts.short", { amount: all(cost.monthlyAll) })}</p>;
  }
  const p = cost.parts!;
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p className="font-medium text-foreground">{t("packageCosts.title", { plan: planName ?? "" })}</p>
      <ul className="space-y-0.5">
        <li>{t("packageCosts.ai", { count: limits.aiRepliesPerDay, unit: UNIT_COST_USD.aiReply, days: DAYS_PER_MONTH, amount: all(p.aiAll) })}</li>
        <li>{t("packageCosts.images", { count: limits.imagesPerDay, unit: UNIT_COST_USD.image, days: DAYS_PER_MONTH, amount: all(p.imagesAll) })}</li>
        <li>{t("packageCosts.video", { count: limits.videosPerDay, unit: UNIT_COST_USD.video, days: DAYS_PER_MONTH, amount: all(p.videoAll) })}</li>
      </ul>
      <p className="font-medium text-foreground">{t("packageCosts.total", { amount: all(cost.monthlyAll) })}</p>
      <p>{t("packageCosts.rule", { amount: all(cost.monthlyAll), rate: USD_TO_ALL })}</p>
    </div>
  );
}
