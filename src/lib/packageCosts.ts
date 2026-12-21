/**
 * Kostot mujore që Pulse AI u paguan ofruesve për një paketë, kur përdoren plotësisht
 * kufijtë ditorë të saj. Kjo shumë mbahet për çdo muaj të nisur kur një paketë anulohet
 * për arsye bindëse (shih Kushtet e pagesës dhe Politikën e rimbursimit).
 *
 * Çmimet për njësi (USD), kontrolluar më 21.12.2026:
 * - Përgjigje AI: mesatarja reale e ai_usage_requests ishte ≈ $0.00037; përdoret $0.0005.
 * - Imazh: Replicate black-forest-labs/flux-schnell, $0.003 për imazh.
 * - Video: Replicate minimax/video-01, $0.50 për video (≈6 sekonda).
 * Kursi: 1 USD = 80 ALL (i njëjti kurs i vendosur nga pronari te lib/currency).
 */
export const UNIT_COST_USD = { aiReply: 0.0005, image: 0.003, video: 0.5 } as const;
export const USD_TO_ALL = 80;
export const DAYS_PER_MONTH = 30;

export type UsageLimits = { aiRepliesPerDay: number; imagesPerDay: number; videosPerDay: number };

export type PackageCost = {
  /** null = pa kufi (Enterprise): kostoja caktohet në marrëveshje. */
  monthlyAll: number | null;
  parts: { aiAll: number; imagesAll: number; videoAll: number } | null;
};

const perMonthAll = (count: number, unitUsd: number) => count * unitUsd * DAYS_PER_MONTH * USD_TO_ALL;

export function packageMonthlyCost(l: UsageLimits): PackageCost {
  if ([l.aiRepliesPerDay, l.imagesPerDay, l.videosPerDay].some((v) => v < 0)) return { monthlyAll: null, parts: null };
  const aiAll = perMonthAll(l.aiRepliesPerDay, UNIT_COST_USD.aiReply);
  const imagesAll = perMonthAll(l.imagesPerDay, UNIT_COST_USD.image);
  const videoAll = perMonthAll(l.videosPerDay, UNIT_COST_USD.video);
  // Rrumbullakim lart në 100 lekë.
  const monthlyAll = Math.ceil((aiAll + imagesAll + videoAll) / 100) * 100;
  return { monthlyAll, parts: { aiAll, imagesAll, videoAll } };
}
