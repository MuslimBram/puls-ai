// LEAH media: generate an image, a video or a voice recording from a prompt.
// Called from leah-chat (the project has no room for another edge function).
// Each kind tries the platform's providers in order (every configured key of
// each) and uses the first that works; the errors of the others are kept on
// the job. Images and voice finish in the request; video runs at the provider
// and the client asks for its status until it is done. Files go to the
// workspace's private leah-attachments storage; the client signs URLs itself.
// deno-lint-ignore no-explicit-any
type Db = any;
let db: Db;

const envAll = (...names: string[]) => [...new Set(names.map((n) => Deno.env.get(n)?.trim() ?? "").filter(Boolean))];
const env = (name: string) => Deno.env.get(name)?.trim() ?? "";
const REPLICATE_KEYS = () => envAll("REPLICATE_API_TOKEN", "LEAH_REPLIKATE_CODE_API_KEY", "LEAH_REPLICATE_CODE_API_KEY");
const OPENAI_KEYS = () => envAll("LEAH_OPENAI_CODE_API_KEY", "OPENAI_API_KEY", "OpenAI_API_keys");
const GEMINI_KEYS = () => envAll("GEMINI_API_KEY", "LEAH_GEMINI_CODE_API_KEY");
const ELEVEN_KEY = () => env("ELEVENLABS_API_KEY");
const CF_ACCOUNT = () => env("LEAH_CLOUDFLARE_ACCOUNT_ID");
const CF_TOKEN = () => env("LEAH_CLOUDFLARE_API_TOKEN");
const OPENAI_VOICES = new Set(["alloy", "echo", "fable", "onyx", "nova", "shimmer"]);

// Daily limits per person, to keep platform spending bounded.
const DAILY_LIMIT: Record<string, number> = { image: 50, video: 10, voice: 50 };

type Kind = "image" | "video" | "voice";
type Job = { id: string; workspace_id: string; kind: Kind; status: string; external_id: string | null; output_path: string | null; error: string | null; provider: string; model: string; prompt: string; created_at: string };
type File = { bytes: Uint8Array; type: string };
type Attempt = { provider: string; model: string; run: () => Promise<File> };
type VideoStart = { provider: string; model: string; start: () => Promise<string> };

const short = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 160);
const b64bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

async function readJson(r: Response, label: string) {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${label} ${r.status}: ${String(body?.error?.message ?? body?.detail ?? body?.errors?.[0]?.message ?? body?.error ?? "").slice(0, 160)}`);
  return body;
}

async function fetchFile(url: string, hosts: RegExp, headers: Record<string, string> = {}): Promise<File> {
  const u = new URL(url);
  if (u.protocol !== "https:" || !hosts.test(u.hostname)) throw new Error("Unexpected output host");
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`download ${r.status}`);
  return { bytes: new Uint8Array(await r.arrayBuffer()), type: r.headers.get("content-type") ?? "application/octet-stream" };
}

// ---- Replicate ----
const REPLICATE_HOSTS = /(^|\.)replicate\.(delivery|com)$/;
async function replicateCreate(key: string, model: string, input: Record<string, unknown>, wait?: number) {
  const r = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(wait ? { Prefer: `wait=${wait}` } : {}) },
    body: JSON.stringify({ input }), signal: AbortSignal.timeout(90000),
  });
  return await readJson(r, "replicate") as { id: string; status: string; output?: unknown; error?: string };
}
async function replicateGet(key: string, id: string) {
  const r = await fetch(`https://api.replicate.com/v1/predictions/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
  return await readJson(r, "replicate") as { id: string; status: string; output?: unknown; error?: string };
}
const firstUrl = (output: unknown): string | null =>
  typeof output === "string" ? output : Array.isArray(output) && typeof output[0] === "string" ? output[0] : null;

// ---- Gemini ----
async function geminiGenerate(key: string, model: string, body: unknown) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000),
  });
  const data = await readJson(r, "gemini");
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const inline = parts.find((p: { inlineData?: { data?: string } }) => p?.inlineData?.data)?.inlineData;
  if (!inline) throw new Error(`gemini returned no media (${data?.candidates?.[0]?.finishReason ?? "empty"})`);
  return inline as { mimeType: string; data: string };
}

// Gemini speech is raw 16-bit PCM; wrap it in a WAV header so browsers play it.
function pcmToWav(pcm: Uint8Array, rate = 24000) {
  const header = new DataView(new ArrayBuffer(44));
  const w = (o: number, s: string) => [...s].forEach((c, i) => header.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); header.setUint32(4, 36 + pcm.length, true); w(8, "WAVE"); w(12, "fmt ");
  header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true);
  header.setUint32(24, rate, true); header.setUint32(28, rate * 2, true); header.setUint16(32, 2, true); header.setUint16(34, 16, true);
  w(36, "data"); header.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length);
  out.set(new Uint8Array(header.buffer), 0); out.set(pcm, 44);
  return out;
}

// ---- Cloudflare Workers AI ----
async function cloudflareRun(model: string, input: unknown) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT()}/ai/run/${model}`, {
    method: "POST", headers: { Authorization: `Bearer ${CF_TOKEN()}`, "Content-Type": "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(120000),
  });
  return (await readJson(r, "cloudflare"))?.result;
}

// ---- Provider chains ----
function imageAttempts(prompt: string): Attempt[] {
  const list: Attempt[] = [];
  const model = env("LEAH_IMAGE_MODEL") || "black-forest-labs/flux-schnell";
  for (const key of REPLICATE_KEYS()) list.push({ provider: "replicate", model, run: async () => {
    let pred = await replicateCreate(key, model, { prompt, output_format: "webp", aspect_ratio: "1:1" }, 60);
    for (let i = 0; i < 20 && !["succeeded", "failed", "canceled"].includes(pred.status); i++) {
      await new Promise((r) => setTimeout(r, 2000));
      pred = await replicateGet(key, pred.id);
    }
    const url = pred.status === "succeeded" ? firstUrl(pred.output) : null;
    if (!url) throw new Error(pred.error || `image ${pred.status}`);
    return await fetchFile(url, REPLICATE_HOSTS);
  } });
  for (const key of OPENAI_KEYS()) for (const m of ["gpt-image-1", "dall-e-3"]) list.push({ provider: "openai", model: m, run: async () => {
    const r = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: m, prompt, size: "1024x1024", n: 1 }), signal: AbortSignal.timeout(120000),
    });
    const body = await readJson(r, "openai");
    const item = body?.data?.[0];
    if (typeof item?.b64_json === "string") return { bytes: b64bytes(item.b64_json), type: "image/png" };
    if (typeof item?.url === "string") return await fetchFile(item.url, /(\.blob\.core\.windows\.net|\.openai\.com)$/);
    throw new Error("openai returned no image");
  } });
  for (const key of GEMINI_KEYS()) list.push({ provider: "gemini", model: "gemini-2.5-flash-image", run: async () => {
    const inline = await geminiGenerate(key, "gemini-2.5-flash-image", { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"] } });
    return { bytes: b64bytes(inline.data), type: inline.mimeType || "image/png" };
  } });
  if (CF_ACCOUNT() && CF_TOKEN()) list.push({ provider: "cloudflare", model: "@cf/black-forest-labs/flux-1-schnell", run: async () => {
    const result = await cloudflareRun("@cf/black-forest-labs/flux-1-schnell", { prompt: prompt.slice(0, 2048), steps: 4 });
    if (typeof result?.image !== "string") throw new Error("cloudflare returned no image");
    return { bytes: b64bytes(result.image), type: "image/jpeg" };
  } });
  return list;
}

function voiceAttempts(text: string, voice: string): Attempt[] {
  const list: Attempt[] = [];
  if (ELEVEN_KEY()) {
    const model = env("LEAH_ELEVENLABS_MODEL") || "eleven_multilingual_v2";
    list.push({ provider: "elevenlabs", model, run: async () => {
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(env("LEAH_ELEVENLABS_VOICE_ID") || "21m00Tcm4TlvDq8ikWAM")}`, {
        method: "POST", headers: { "xi-api-key": ELEVEN_KEY(), "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({ text, model_id: model }), signal: AbortSignal.timeout(120000),
      });
      if (!r.ok) throw new Error(`elevenlabs ${r.status}`);
      return { bytes: new Uint8Array(await r.arrayBuffer()), type: "audio/mpeg" };
    } });
  }
  for (const key of OPENAI_KEYS()) for (const m of ["gpt-4o-mini-tts", "tts-1"]) list.push({ provider: "openai", model: m, run: async () => {
    const r = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: m, voice: OPENAI_VOICES.has(voice) ? voice : "nova", input: text, response_format: "mp3" }), signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) await readJson(r, "openai");
    return { bytes: new Uint8Array(await r.arrayBuffer()), type: "audio/mpeg" };
  } });
  for (const key of GEMINI_KEYS()) list.push({ provider: "gemini", model: "gemini-2.5-flash-preview-tts", run: async () => {
    const inline = await geminiGenerate(key, "gemini-2.5-flash-preview-tts", {
      contents: [{ parts: [{ text }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } } },
    });
    const rate = Number(/rate=(\d+)/.exec(inline.mimeType ?? "")?.[1] ?? 24000);
    return { bytes: pcmToWav(b64bytes(inline.data), rate), type: "audio/wav" };
  } });
  if (CF_ACCOUNT() && CF_TOKEN()) list.push({ provider: "cloudflare", model: "@cf/myshell-ai/melotts", run: async () => {
    const result = await cloudflareRun("@cf/myshell-ai/melotts", { prompt: text, lang: "en" });
    if (typeof result?.audio !== "string") throw new Error("cloudflare returned no audio");
    return { bytes: b64bytes(result.audio), type: "audio/mpeg" };
  } });
  return list;
}

// external_id is "<key index>|<provider id>" so the status check uses the same key.
function videoStarts(prompt: string): VideoStart[] {
  const list: VideoStart[] = [];
  const model = env("LEAH_VIDEO_MODEL") || "minimax/video-01";
  REPLICATE_KEYS().forEach((key, i) => list.push({ provider: "replicate", model, start: async () => `${i}|${(await replicateCreate(key, model, { prompt, prompt_optimizer: true })).id}` }));
  OPENAI_KEYS().forEach((key, i) => list.push({ provider: "openai", model: "sora-2", start: async () => {
    const r = await fetch("https://api.openai.com/v1/videos", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "sora-2", prompt, seconds: "4", size: "1280x720" }), signal: AbortSignal.timeout(60000),
    });
    return `${i}|${(await readJson(r, "openai")).id}`;
  } }));
  GEMINI_KEYS().forEach((key, i) => list.push({ provider: "gemini", model: "veo-3.0-fast-generate-001", start: async () => {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/veo-3.0-fast-generate-001:predictLongRunning", {
      method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ instances: [{ prompt }] }), signal: AbortSignal.timeout(60000),
    });
    return `${i}|${(await readJson(r, "gemini")).name}`;
  } }));
  return list;
}

// ---- Jobs ----
async function store(job: Job, file: File) {
  const type = file.type.split(";")[0];
  const ext = type.includes("webp") ? "webp" : type.includes("png") ? "png" : type.includes("jpeg") ? "jpg" : type.includes("mp4") ? "mp4" : type.includes("wav") ? "wav" : type.includes("mpeg") ? "mp3" : "bin";
  const path = `${job.workspace_id}/media/${job.id}.${ext}`;
  const { error } = await db.storage.from("leah-attachments").upload(path, file.bytes, { contentType: type, upsert: true });
  if (error) throw error;
  return path;
}

async function update(id: string, patch: Partial<Job>) {
  const { data, error } = await db.from("leah_media_jobs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select("*").single();
  if (error) throw error;
  return data as Job;
}

async function runChain(job: Job, attempts: Attempt[]): Promise<Job> {
  const errors: string[] = [];
  for (const a of attempts) {
    try {
      const file = await a.run();
      return await update(job.id, { status: "succeeded", provider: a.provider, model: a.model, error: errors.join("; ").slice(0, 900) || null, output_path: await store(job, file) });
    } catch (e) {
      errors.push(`${a.provider}/${a.model}: ${short(e)}`);
    }
  }
  return await update(job.id, { status: "failed", error: errors.join("; ").slice(0, 900) || "No provider is configured" });
}

async function startVideo(job: Job): Promise<Job> {
  const errors: string[] = [];
  for (const s of videoStarts(job.prompt)) {
    try {
      const external = await s.start();
      return await update(job.id, { status: "running", provider: s.provider, model: s.model, external_id: external, error: errors.join("; ").slice(0, 900) || null });
    } catch (e) {
      errors.push(`${s.provider}/${s.model}: ${short(e)}`);
    }
  }
  return await update(job.id, { status: "failed", error: errors.join("; ").slice(0, 900) || "No video provider is configured" });
}

async function pollVideo(job: Job): Promise<Job> {
  if (job.status !== "running" || !job.external_id) return job;
  const sep = job.external_id.indexOf("|");
  const index = Number(job.external_id.slice(0, sep));
  const id = job.external_id.slice(sep + 1);
  if (job.provider === "replicate") {
    const key = REPLICATE_KEYS()[index];
    const pred = await replicateGet(key, id);
    if (pred.status === "failed" || pred.status === "canceled") return await update(job.id, { status: "failed", error: (pred.error || pred.status).slice(0, 300) });
    if (pred.status !== "succeeded") return job;
    const url = firstUrl(pred.output);
    if (!url) return await update(job.id, { status: "failed", error: "video had no output" });
    return await update(job.id, { status: "succeeded", output_path: await store(job, { ...(await fetchFile(url, REPLICATE_HOSTS)), type: "video/mp4" }) });
  }
  if (job.provider === "openai") {
    const key = OPENAI_KEYS()[index];
    const v = await readJson(await fetch(`https://api.openai.com/v1/videos/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30000) }), "openai");
    if (v.status === "failed") return await update(job.id, { status: "failed", error: String(v.error?.message ?? "video failed").slice(0, 300) });
    if (v.status !== "completed") return job;
    const r = await fetch(`https://api.openai.com/v1/videos/${encodeURIComponent(id)}/content`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(120000) });
    if (!r.ok) throw new Error(`openai video download ${r.status}`);
    return await update(job.id, { status: "succeeded", output_path: await store(job, { bytes: new Uint8Array(await r.arrayBuffer()), type: "video/mp4" }) });
  }
  if (job.provider === "gemini") {
    const key = GEMINI_KEYS()[index];
    if (!/^models\/[\w.-]+\/operations\/[\w.-]+$/.test(id)) throw new Error("Unexpected operation id");
    const op = await readJson(await fetch(`https://generativelanguage.googleapis.com/v1beta/${id}`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(30000) }), "gemini");
    if (!op.done) return job;
    if (op.error) return await update(job.id, { status: "failed", error: String(op.error.message ?? "video failed").slice(0, 300) });
    const uri = op.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
    if (typeof uri !== "string") return await update(job.id, { status: "failed", error: "video had no output" });
    const file = await fetchFile(uri, /^generativelanguage\.googleapis\.com$/, { "x-goog-api-key": key });
    return await update(job.id, { status: "succeeded", output_path: await store(job, { ...file, type: "video/mp4" }) });
  }
  return job;
}

const view = (j: Job) => ({ id: j.id, kind: j.kind, status: j.status, output_path: j.output_path, error: j.status === "failed" ? j.error : null, provider: j.provider, model: j.model, prompt: j.prompt, created_at: j.created_at });

export type MediaSession = { userId: string; workspaceId: string };

// Returns [httpStatus, body]. The caller has already checked the session and the role.
export async function handleLeahMedia(client: Db, session: MediaSession, body: Record<string, unknown>): Promise<[number, unknown]> {
  db = client;
  let jobId: string | null = null;
  try {
    if (body.action === "media_status") {
      const id = typeof body.id === "string" ? body.id : "";
      const { data: job } = await db.from("leah_media_jobs").select("*").eq("id", id).eq("workspace_id", session.workspaceId).maybeSingle();
      if (!job) return [404, { error: "Not found" }];
      const fresh = job.kind === "video" ? await pollVideo(job as Job).catch(async (e) => await update(job.id, { status: "failed", error: short(e) })) : job as Job;
      return [200, view(fresh)];
    }
    const media = (body.media ?? {}) as Record<string, unknown>;
    const kind = media.kind as Kind;
    if (!["image", "video", "voice"].includes(kind)) return [400, { error: "kind must be image, video or voice" }];
    const prompt = typeof media.prompt === "string" ? media.prompt.trim() : "";
    if (prompt.length < 2 || prompt.length > (kind === "voice" ? 4000 : 2000)) return [400, { error: "Prompt is required (2–2000 characters; voice up to 4000)" }];

    const since = new Date(Date.now() - 864e5).toISOString();
    const { count } = await db.from("leah_media_jobs").select("id", { count: "exact", head: true })
      .eq("user_id", session.userId).eq("kind", kind).gte("created_at", since);
    if ((count ?? 0) >= DAILY_LIMIT[kind]) return [429, { error: `Daily ${kind} limit reached (${DAILY_LIMIT[kind]})` }];

    let threadId: string | null = null;
    if (typeof body.thread_id === "string" && /^[0-9a-f-]{36}$/i.test(body.thread_id)) {
      const { data: t } = await db.from("leah_work_threads").select("id").eq("id", body.thread_id).eq("workspace_id", session.workspaceId).maybeSingle();
      threadId = t?.id ?? null;
    }
    if (!threadId) {
      const { data: t, error: threadError } = await db.from("leah_work_threads").insert({
        workspace_id: session.workspaceId, user_id: session.userId, title: prompt.replace(/\s+/g, " ").slice(0, 80),
      }).select("id").single();
      if (threadError) throw threadError;
      threadId = t.id;
    } else {
      await db.from("leah_work_threads").update({ updated_at: new Date().toISOString() }).eq("id", threadId);
    }
    const { data: created, error: insertError } = await db.from("leah_media_jobs").insert({
      workspace_id: session.workspaceId, user_id: session.userId, thread_id: threadId, kind, prompt, provider: "pending", model: "pending", status: "queued",
    }).select("*").single();
    if (insertError) throw insertError;
    jobId = created.id;

    const job = created as Job;
    const result = kind === "image" ? await runChain(job, imageAttempts(prompt))
      : kind === "video" ? await startVideo(job)
      : await runChain(job, voiceAttempts(prompt, typeof media.voice === "string" ? media.voice : "nova"));
    return [200, { ...view(result), thread_id: threadId }];
  } catch (error) {
    const message = error instanceof Error ? error.message : "LEAH media error";
    if (jobId) await db.from("leah_media_jobs").update({ status: "failed", error: message.slice(0, 300), updated_at: new Date().toISOString() }).eq("id", jobId);
    return [502, { error: message.slice(0, 300), id: jobId }];
  }
}

// ---- Public material search ----
// Photos, videos, sounds and green-screen clips that anyone may reuse. Openverse
// and Wikimedia Commons need no key; Pexels and Pixabay are used when their key
// is set. Only public domain, CC0 and CC BY are kept (never share-alike or
// non-commercial), and the creator and licence travel with every result.
type PublicKind = "photo" | "video" | "audio" | "greenscreen";
type PublicItem = { id: string; source: string; kind: "photo" | "video" | "audio"; title: string; thumb: string; url: string; page: string; license: string; creator: string };

const FREE_LICENSE = /^(public domain|pd\b|cc0|cc[ -]by(?![- ]?(sa|nc|nd))( \d|$|-\d))/i;
const https = (u: unknown) => typeof u === "string" && /^https:\/\//i.test(u) ? u : "";
const clean = (u: unknown, max = 140) => String(u ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max);
const PEXELS_KEY = () => env("PEXELS_API_KEY");
const PIXABAY_KEY = () => env("PIXABAY_API_KEY");

async function getJson(url: string, headers: Record<string, string> = {}) {
  const r = await fetch(url, { headers: { "User-Agent": "PulseAI-LEAH/1.0", ...headers }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`${new URL(url).hostname} ${r.status}`);
  return await r.json();
}

async function openverse(q: string, kind: "photo" | "audio"): Promise<PublicItem[]> {
  const path = kind === "photo" ? "images" : "audio";
  const d = await getJson(`https://api.openverse.org/v1/${path}/?q=${encodeURIComponent(q)}&license=cc0,pdm,by&page_size=12`);
  return (d.results ?? []).flatMap((x: Record<string, unknown>) => {
    const url = https(x.url);
    if (!url) return [];
    const lic = String(x.license ?? "").toLowerCase();
    return [{ id: `ov-${x.id}`, source: "Openverse", kind, title: clean(x.title) || q, thumb: https(x.thumbnail) || (kind === "photo" ? url : ""), url, page: https(x.foreign_landing_url) || url, license: lic === "pdm" ? "Public domain" : lic === "cc0" ? "CC0" : `CC BY ${clean(x.license_version, 6)}`.trim(), creator: clean(x.creator, 80) }];
  });
}

async function commons(q: string, kind: "photo" | "video"): Promise<PublicItem[]> {
  const term = `${q} ${kind === "video" ? "filetype:video" : "filetype:bitmap"}`;
  const d = await getJson(`https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=15&gsrsearch=${encodeURIComponent(term)}&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=320`);
  return Object.values((d.query?.pages ?? {}) as Record<string, Record<string, unknown>>).flatMap((pg) => {
    const info = (pg.imageinfo as Record<string, unknown>[] | undefined)?.[0];
    if (!info) return [];
    const meta = (info.extmetadata ?? {}) as Record<string, { value?: string }>;
    const license = clean(meta.LicenseShortName?.value, 40);
    const url = https(info.url);
    if (!url || !FREE_LICENSE.test(license)) return [];
    return [{ id: `wc-${pg.pageid}`, source: "Wikimedia Commons", kind, title: clean(String(pg.title ?? "").replace(/^File:/, "")), thumb: https(info.thumburl), url, page: https(info.descriptionurl) || url, license, creator: clean(meta.Artist?.value, 80) }];
  });
}

async function pexels(q: string, kind: "photo" | "video"): Promise<PublicItem[]> {
  const key = PEXELS_KEY();
  if (!key) return [];
  const d = await getJson(kind === "video" ? `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&per_page=12` : `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=12`, { Authorization: key });
  if (kind === "video") {
    return (d.videos ?? []).flatMap((v: Record<string, unknown>) => {
      const files = ((v.video_files ?? []) as Record<string, unknown>[]).filter((f) => f.file_type === "video/mp4" && https(f.link)).sort((a, b) => Number(a.width ?? 0) - Number(b.width ?? 0));
      const pick = files.find((f) => Number(f.width ?? 0) >= 1280) ?? files[files.length - 1];
      return pick ? [{ id: `px-${v.id}`, source: "Pexels", kind: "video" as const, title: clean((v.user as Record<string, unknown>)?.name) ? `Pexels ${v.id}` : `Pexels ${v.id}`, thumb: https(v.image), url: https(pick.link), page: https(v.url), license: "Pexels licence", creator: clean((v.user as Record<string, unknown>)?.name, 80) }] : [];
    });
  }
  return (d.photos ?? []).flatMap((x: Record<string, unknown>) => {
    const src = (x.src ?? {}) as Record<string, unknown>;
    const url = https(src.large2x) || https(src.large);
    return url ? [{ id: `px-${x.id}`, source: "Pexels", kind: "photo" as const, title: clean(x.alt) || q, thumb: https(src.medium) || url, url, page: https(x.url), license: "Pexels licence", creator: clean(x.photographer, 80) }] : [];
  });
}

async function pixabay(q: string, kind: "photo" | "video"): Promise<PublicItem[]> {
  const key = PIXABAY_KEY();
  if (!key) return [];
  const d = await getJson(`https://pixabay.com/api/${kind === "video" ? "videos/" : ""}?key=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}&per_page=12&safesearch=true`);
  return (d.hits ?? []).flatMap((h: Record<string, unknown>) => {
    if (kind === "video") {
      const vs = (h.videos ?? {}) as Record<string, Record<string, unknown>>;
      const url = https(vs.large?.url) || https(vs.medium?.url);
      return url ? [{ id: `pb-${h.id}`, source: "Pixabay", kind: "video" as const, title: clean(h.tags) || q, thumb: https(`https://i.vimeocdn.com/video/${h.picture_id}_295x166.jpg`), url, page: https(h.pageURL), license: "Pixabay licence", creator: clean(h.user, 80) }] : [];
    }
    const url = https(h.largeImageURL) || https(h.webformatURL);
    return url ? [{ id: `pb-${h.id}`, source: "Pixabay", kind: "photo" as const, title: clean(h.tags) || q, thumb: https(h.webformatURL) || url, url, page: https(h.pageURL), license: "Pixabay licence", creator: clean(h.user, 80) }] : [];
  });
}

export async function handlePublicSearch(body: Record<string, unknown>): Promise<[number, unknown]> {
  const s = (body.search ?? {}) as Record<string, unknown>;
  const q = typeof s.q === "string" ? s.q.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  const kind = (["photo", "video", "audio", "greenscreen"].includes(String(s.kind)) ? s.kind : "photo") as PublicKind;
  if (q.length < 2) return [400, { error: "Write at least two characters to search" }];
  const green = kind === "greenscreen";
  const term = green ? `${q} green screen` : q;
  const tasks: Promise<PublicItem[]>[] = kind === "audio" ? [openverse(q, "audio")]
    : kind === "photo" ? [openverse(q, "photo"), commons(q, "photo"), pexels(q, "photo"), pixabay(q, "photo")]
    : [commons(term, "video"), pexels(term, "video"), pixabay(term, "video")];
  const settled = await Promise.allSettled(tasks);
  const items = settled.flatMap((r) => r.status === "fulfilled" ? r.value : []).slice(0, 36);
  const notes: string[] = [];
  if ((kind === "video" || green) && !PEXELS_KEY() && !PIXABAY_KEY()) notes.push("stock_video_keys_missing");
  if (items.length === 0 && settled.some((r) => r.status === "rejected")) notes.push("source_unavailable");
  return [200, { items, notes }];
}
