export type MonthTokens = { used: number; included: number | null } | null;

/** Reads the month's figures from the server's usage summary: tokens used and the plan's allowance. */
export function monthFromSummary(usage: Record<string, unknown> | null | undefined): MonthTokens {
  if (!usage) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const included = typeof usage.included_monthly_tokens === "number" ? usage.included_monthly_tokens : null;
  return { used: num(usage.managed_tokens) + num(usage.byok_tokens), included };
}
