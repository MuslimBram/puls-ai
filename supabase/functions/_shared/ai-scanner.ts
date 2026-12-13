/**
 * _shared/ai-scanner.ts
 *
 * Ndihmës për AI Scanner: ku dhe kur të postohet, i nxjerrë vetëm nga të dhëna reale.
 *
 *  • Ku    = vetëm platformat ku workspace-i ka një kanal të lidhur që lejon postime.
 *  • Kur   = (1) posting_schedules me engagement të matur, përndryshe
 *            (2) orët kur audienca shkruan në atë kanal (mesazhe hyrëse), përndryshe
 *            (3) orët kur audienca shkruan në çdo kanal, përndryshe
 *            (4) asnjë orar — `recommended_at = null`, me arsyen "no_data".
 *    Asnjëherë nuk vendoset një orë "e zakonshme" e shpikur.
 *
 * Konventa e kohës: UTC; day_of_week 0 = e diel (si Date.getUTCDay()).
 * Ndërfaqja e shfaq në orën lokale të përdoruesit.
 */

// deno-lint-ignore no-explicit-any
type Sb = any;

/** Kanalet ku Pulse mund të postojë përmbajtje publike. */
export const POSTABLE_PLATFORMS = [
  "facebook",
  "instagram",
  "linkedin",
  "tiktok",
  "youtube",
  "telegram",
  "twitter",
  "x",
  "threads",
] as const;

/** Mesazhet e provave të brendshme nuk janë zëri i audiencës. */
const TEST_METADATA_KEYS = ["probe", "hapi4_stage2_certification"];

/** Sa mesazhe duhen që një orë të quhet "e matur". */
export const MIN_ACTIVITY_SAMPLE = 5;

export type TimeBasis =
  | "posting_schedules"
  | "audience_activity_channel"
  | "audience_activity_all"
  | "no_data";

export interface Slot {
  dow: number; // 0 = e diel
  hour: number; // 0..23 UTC
  weight: number; // engagement_score ose numri i mesazheve
}

export interface SlotRecommendation {
  recommended_at: string | null;
  basis: TimeBasis;
  sample_size: number;
  slot: { dow: number; hour: number } | null;
}

export interface AudienceMessage {
  id: string;
  channel_type: string;
  text: string;
  at: string;
}

/** Heq email-et dhe numrat e telefonit para se teksti t'i dërgohet modelit. */
export function redactPersonalData(text: string): string {
  return text
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[email]")
    .replace(/(?:\+?\d[\d\s().-]{6,}\d)/g, "[telefon]");
}

/** Platformat e lidhura që lejojnë postime për këtë workspace. */
export async function connectedPostablePlatforms(sb: Sb, workspaceId: string): Promise<string[]> {
  const { data, error } = await sb
    .from("channels")
    .select("channel_type, connection_status, is_enabled")
    .eq("workspace_id", workspaceId)
    .eq("connection_status", "connected");
  if (error) throw new Error(`channels read failed: ${error.message}`);
  const set = new Set<string>();
  for (const row of data ?? []) {
    const t = String(row.channel_type || "").toLowerCase();
    if (row.is_enabled === false) continue;
    if ((POSTABLE_PLATFORMS as readonly string[]).includes(t)) set.add(t === "x" ? "twitter" : t);
  }
  return [...set];
}

/** Mesazhet hyrëse reale të audiencës (pa provat e brendshme) në dritaren e dhënë. */
export async function loadAudienceMessages(
  sb: Sb,
  workspaceId: string,
  sinceIso: string,
  limit = 300,
): Promise<AudienceMessage[]> {
  const { data, error } = await sb
    .from("inbox_messages")
    .select("id, channel_type, message_content, message_timestamp, created_at, metadata")
    .eq("workspace_id", workspaceId)
    .eq("direction", "inbound")
    .gte("created_at", sinceIso)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`inbox_messages read failed: ${error.message}`);
  const out: AudienceMessage[] = [];
  for (const row of data ?? []) {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    if (TEST_METADATA_KEYS.some((k) => k in meta)) continue;
    const text = String(row.message_content ?? "").trim();
    if (!text) continue;
    out.push({
      id: row.id,
      channel_type: String(row.channel_type || "unknown").toLowerCase(),
      text,
      at: row.message_timestamp || row.created_at,
    });
  }
  return out;
}

/** Histogram (dita, ora) i aktivitetit të audiencës; opsionalisht vetëm për një kanal. */
export function activitySlots(messages: AudienceMessage[], channel?: string): { slots: Slot[]; sample: number } {
  const counts = new Map<string, Slot>();
  let sample = 0;
  for (const m of messages) {
    if (channel && m.channel_type !== channel) continue;
    const d = new Date(m.at);
    if (Number.isNaN(d.getTime())) continue;
    sample++;
    const key = `${d.getUTCDay()}-${d.getUTCHours()}`;
    const cur = counts.get(key) ?? { dow: d.getUTCDay(), hour: d.getUTCHours(), weight: 0 };
    cur.weight += 1;
    counts.set(key, cur);
  }
  const slots = [...counts.values()].sort((a, b) => b.weight - a.weight);
  return { slots, sample };
}

/** Slotet nga posting_schedules (engagement i matur) për një kanal. */
export async function loadScheduleSlots(sb: Sb, workspaceId: string): Promise<Map<string, Slot[]>> {
  const { data, error } = await sb
    .from("posting_schedules")
    .select("channel, day_of_week, hour_of_day, engagement_score, recommended, metadata")
    .eq("workspace_id", workspaceId);
  if (error) throw new Error(`posting_schedules read failed: ${error.message}`);
  const map = new Map<string, Slot[]>();
  for (const row of data ?? []) {
    // Rreshtat që i shkruan vetë skaneri nga aktiviteti nuk janë engagement i matur;
    // ata rillogariten nga mesazhet, ndaj këtu i anashkalojmë që të mos numërohen dy herë.
    if ((row.metadata as Record<string, unknown> | null)?.source === "ai_scanner") continue;
    if (row.engagement_score == null) continue;
    const ch = String(row.channel || "").toLowerCase();
    const list = map.get(ch) ?? [];
    list.push({ dow: row.day_of_week, hour: row.hour_of_day, weight: Number(row.engagement_score) });
    map.set(ch, list);
  }
  for (const list of map.values()) list.sort((a, b) => b.weight - a.weight);
  return map;
}

/** Hera e ardhshme (UTC) e slotit, të paktën `minLeadHours` nga tani. */
export function nextOccurrence(slot: { dow: number; hour: number }, now: Date, minLeadHours = 2): Date {
  const earliest = new Date(now.getTime() + minLeadHours * 3600_000);
  const d = new Date(Date.UTC(earliest.getUTCFullYear(), earliest.getUTCMonth(), earliest.getUTCDate(), slot.hour, 0, 0));
  let delta = (slot.dow - d.getUTCDay() + 7) % 7;
  d.setUTCDate(d.getUTCDate() + delta);
  if (d < earliest) {
    delta = 7;
    d.setUTCDate(d.getUTCDate() + delta);
  }
  return d;
}

/**
 * Zgjedh orarin për një postim në një platformë. `taken` mban orët e zëna
 * (ISO) që dy sugjerime të mos bien në të njëjtën orë.
 */
export function recommendSlot(input: {
  platform: string;
  schedules: Map<string, Slot[]>;
  messages: AudienceMessage[];
  now: Date;
  taken: Set<string>;
}): SlotRecommendation {
  const candidates: Array<{ slots: Slot[]; basis: TimeBasis; sample: number }> = [];

  const sched = input.schedules.get(input.platform) ?? [];
  if (sched.length) candidates.push({ slots: sched, basis: "posting_schedules", sample: sched.length });

  const ch = activitySlots(input.messages, input.platform);
  if (ch.sample >= MIN_ACTIVITY_SAMPLE) candidates.push({ slots: ch.slots, basis: "audience_activity_channel", sample: ch.sample });

  const all = activitySlots(input.messages);
  if (all.sample >= MIN_ACTIVITY_SAMPLE) candidates.push({ slots: all.slots, basis: "audience_activity_all", sample: all.sample });

  for (const c of candidates) {
    for (const slot of c.slots.slice(0, 6)) {
      const when = nextOccurrence(slot, input.now);
      // Ora e zënë nga një sugjerim tjetër → kalo te sloti tjetër më i mirë.
      if (input.taken.has(when.toISOString())) continue;
      input.taken.add(when.toISOString());
      return { recommended_at: when.toISOString(), basis: c.basis, sample_size: c.sample, slot: { dow: slot.dow, hour: slot.hour } };
    }
  }
  return { recommended_at: null, basis: "no_data", sample_size: 0, slot: null };
}

/** Platforma me më shumë aktivitet reale të audiencës mes atyre të lidhura. */
export function busiestPlatform(platforms: string[], messages: AudienceMessage[]): string | null {
  if (!platforms.length) return null;
  let best = platforms[0];
  let bestCount = -1;
  for (const p of platforms) {
    const n = messages.filter((m) => m.channel_type === p).length;
    if (n > bestCount) {
      best = p;
      bestCount = n;
    }
  }
  return best;
}

const TITLE_STOPWORDS = new Set([
  "the", "and", "for", "with", "your", "our", "you", "from", "into", "that", "this", "how", "why", "what",
  "dhe", "për", "me", "nga", "një", "tuaj", "tuaja", "juaj", "juaja", "ose",
]);

/** Fjalët me kuptim të një titulli (pa shenja, pa fjalë të shkurtra e pa fjalë lidhëse). */
export function titleTokens(title: string): Set<string> {
  const words = String(title ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !TITLE_STOPWORDS.has(w));
  return new Set(words);
}

/** Dy tituj që thonë pothuajse të njëjtën gjë (ngjashmëri Jaccard e fjalëve ≥ 0.6). */
export function isNearDuplicateTitle(a: string, b: string, threshold = 0.6): boolean {
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  if (!ta.size || !tb.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter) >= threshold;
}
