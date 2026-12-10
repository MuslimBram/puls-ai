import type { Plan, PlanKey } from "@/types/monetization";

export type MonetizationPlan = Plan & {
  badgeLabel?: string | null;
  stripePriceId?: string | null;
  stripeProductId?: string | null;
};

export const isUnlimited = (value: number) => value === -1;

export const formatLimitValue = (value: number, label: string, sq = false) =>
  isUnlimited(value) ? (sq ? `${label} pa kufi` : `Unlimited ${label}`) : `${value} ${label}`;

export const getPlanChangeIntent = (
  currentPlanKey: PlanKey,
  targetPlanKey: PlanKey,
  planOrder: PlanKey[],
): "current" | "upgrade" | "downgrade" | "contact" => {
  if (currentPlanKey === targetPlanKey) return "current";
  if (targetPlanKey === "enterprise") return "contact";

  const currentIndex = planOrder.indexOf(currentPlanKey);
  const targetIndex = planOrder.indexOf(targetPlanKey);

  if (currentIndex === -1 || targetIndex === -1) return "upgrade";
  return targetIndex > currentIndex ? "upgrade" : "downgrade";
};

export const getPlanActionLabel = (
  intent: ReturnType<typeof getPlanChangeIntent>,
  ctaLabel: string,
  sq = false,
) => {
  switch (intent) {
    case "current":
      return sq ? "Plani aktual" : "Current plan";
    case "downgrade":
      return sq ? "Ul planin" : "Downgrade";
    case "contact":
      return ctaLabel || (sq ? "Kontakto shitjet" : "Contact sales");
    default:
      return ctaLabel || (sq ? "Ngri planin" : "Upgrade");
  }
};
