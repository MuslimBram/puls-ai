import { useTranslation } from "react-i18next";
import { usePricingSettings } from "@/hooks/usePricingSettings";
import { formatALL } from "@/lib/currency";
import { packageMonthlyCost } from "@/lib/packageCosts";

/** Tabela e kostove mujore të ofruesve për çdo paketë, nga të dhënat aktuale të planeve. */
export function PackageCostTable({ lang }: { lang?: "en" | "sq" } = {}) {
  const { t: tDefault, i18n } = useTranslation();
  const t = lang ? i18n.getFixedT(lang) : tDefault;
  const { plans } = usePricingSettings();
  const rows = (plans || [])
    .map((p) => p as unknown as Record<string, unknown>)
    .filter((p) => Number(p.monthly_price_all ?? p.monthly_price ?? 0) > 0)
    .sort((a, b) => Number(a.monthly_price_all ?? a.monthly_price) - Number(b.monthly_price_all ?? b.monthly_price));
  if (!rows.length) return null;
  return (
    <div className="mt-6 space-y-2">
      <h3 className="font-semibold text-foreground">{t("packageCosts.tableTitle")}</h3>
      <p className="text-sm text-muted-foreground">{t("packageCosts.tableIntro")}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left">
            <th className="py-2 pr-3">{t("packageCosts.colPlan")}</th>
            <th className="py-2 pr-3">{t("packageCosts.colPrice")}</th>
            <th className="py-2">{t("packageCosts.colCost")}</th>
          </tr></thead>
          <tbody>
            {rows.map((p) => {
              const cost = packageMonthlyCost({
                aiRepliesPerDay: Number(p.ai_replies_per_day_limit ?? -1),
                imagesPerDay: Number(p.daily_image_limit ?? -1),
                videosPerDay: Number(p.daily_video_limit ?? -1),
              });
              return (
                <tr key={String(p.plan_key)} className="border-b last:border-0">
                  <td className="py-2 pr-3">{String(p.plan_label || p.plan_key)}</td>
                  <td className="py-2 pr-3">{formatALL(Number(p.monthly_price_all ?? p.monthly_price))}</td>
                  <td className="py-2">{cost.monthlyAll === null ? t("packageCosts.custom") : formatALL(cost.monthlyAll)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
