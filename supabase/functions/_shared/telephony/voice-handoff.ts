// Keep the caller's words separate from routing: only configured destinations may be dialed.
export const HUMAN_HANDOFF_CODE = "live-agent-handoff";

export function wantsHumanOperator(transcript: string): boolean {
  const words = transcript.normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (/\b(?:mos me lidh|nuk dua|s dua|do not|don t|no need|without)\b/.test(words)) return false;
  if (/^(?:(?:please|ju lutem) )?(?:(?:nje|an?|a real) )?(?:operator(?:in)?|agjent(?:in)?|agent|human(?: agent)?|representative|person real)(?: (?:please|ju lutem))?$/.test(words)) return true;
  return /\b(?:me lidh(?:ni)? me|dua (?:te|me) (?:flas|fol) me|mund (?:te|me) (?:flas|fol) me|a (?:mund(?:em)?|ka mundesi) (?:te|me) (?:flas|fol) me|a (?:mund|munesh|muneni) (?:te|t )?me lidh(?:esh|ni)? me|connect me (?:to|with)|(?:speak|talk) (?:to|with))\s+(?:(?:a|an|the|nje|ndonje) )?(?:(?:real|live) )?(?:operator(?:in)?|agjent(?:in)?|agent|person(?: real)?|njeri|human(?: agent)?|someone|representative|manager|menaxher(?:in)?|punonjes(?:in)?)\b/.test(words);
}

export function shouldRouteRelayExit(params: { sessionStatus?: string; handoffData?: string }): boolean {
  if (params.sessionStatus === "failed") return true;
  try {
    const data = JSON.parse(params.handoffData ?? "null");
    return data?.reasonCode === HUMAN_HANDOFF_CODE && data.reason === "caller_requested";
  } catch {
    return false;
  }
}

export function operatorPhone(
  candidates: Array<string | null | undefined>,
  blocked: Array<string | null | undefined>,
): string | null {
  const normalize = (value?: string | null) => (value ?? "").replace(/[\s().-]/g, "");
  const blockedNumbers = new Set(blocked.map(normalize));
  return candidates.map(normalize)
    .find((number) => /^\+[1-9]\d{1,14}$/.test(number) && !blockedNumbers.has(number)) ?? null;
}
