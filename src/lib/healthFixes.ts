/**
 * Kthen pikat e dobëta të Business Health, nga më e dobëta, me veprimin konkret për secilën.
 * Përdoret nga karta e shëndetit dhe nga mesazhi i aktivizimit.
 */
export type HealthScores = {
  lead_volume_score?: number | null;
  channel_activity_score?: number | null;
  response_speed_score?: number | null;
  automation_usage_score?: number | null;
};

export type HealthFix = { key: string; score: number; label: string; action: string; href: string };

const FIXES = {
  lead_volume_score: {
    en: ["Lead Volume", "Add keywords or lead sources"],
    sq: ["Volumi i lead-eve", "Shtoni fjalë kyçe ose burime lead-esh"],
    href: "/leads",
  },
  channel_activity_score: {
    en: ["Channel Activity", "Connect or reactivate channels"],
    sq: ["Aktiviteti i kanaleve", "Lidhni ose riaktivizoni kanale"],
    href: "/connections",
  },
  response_speed_score: {
    en: ["Response Speed", "Reply to waiting conversations"],
    sq: ["Shpejtësia e përgjigjes", "Përgjigjuni bisedave që presin"],
    href: "/inbox",
  },
  automation_usage_score: {
    en: ["Automation", "Turn on a follow-up automation"],
    sq: ["Automatizimi", "Aktivizoni një automatizim follow-up"],
    href: "/automations",
  },
} as const;

export function healthFixes(scores: HealthScores | null | undefined, sq: boolean, below = 60): HealthFix[] {
  if (!scores) return [];
  return (Object.keys(FIXES) as (keyof typeof FIXES)[])
    .map((key) => ({ key, score: Number(scores[key] ?? 0) }))
    .filter((x) => x.score < below)
    .sort((a, b) => a.score - b.score)
    .map(({ key, score }) => {
      const [label, action] = sq ? FIXES[key].sq : FIXES[key].en;
      return { key, score, label, action, href: FIXES[key].href };
    });
}
