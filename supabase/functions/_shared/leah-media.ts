// LEAH media: generate an image, a video or a voice recording from a prompt.
// Called from leah-chat (the project has no room for another edge function).
// Images and voice finish in the request; video runs at the provider and the
// client asks for its status until it is done. Files go to the workspace's
// private leah-attachments storage; the client signs URLs itself.
// deno-lint-ignore no-explicit-any
type Db = any;
let db: Db;

const env = (...names: string[]) => names.map((n) => Deno.env.get(n)?.trim()).find((v) => v) ?? "";
const REPLICATE_KEY = () => env("REPLICATE_API_TOKEN", "LEAH_REPLIKATE_CODE_API_KEY", "LEAH_REPLICATE_CODE_API_KEY");
const OPENAI_KEY = () => env("LEAH_OPENAI_CODE_API_KEY", "OPENAI_API_KEY", "OpenAI_API_keys");
const ELEVEN_KEY = () => env("ELEVENLABS_API_KEY");
const IMAGE_MODEL = () => env("LEAH_IMAGE_MODEL") || "black-forest-labs/flux-schnell";
const OPENAI_IMAGE_MODEL = () => env("LEAH_OPENAI_IMAGE_MODEL") || "gpt-image-1";
const VIDEO_MODEL = () => env("LEAH_VIDEO_MODEL") || "minimax/video-01";
const OPENAI_TTS_MODEL = () => env("LEAH_TTS_MODEL") || "tts-1";
const ELEVEN_MODEL = () => env("LEAH_ELEVENLABS_MODEL") || "eleven_multilingual_v2";
const ELEVEN_VOICE = () => env("LEAH_ELEVENLABS_VOICE_ID") || "21m00Tcm4TlvDq8ikWAM";
const OPENAI_VOICES = new Set(["alloy", "echo", "fable", "onyx", "nova", "shimmer"]);

// Daily limits per person, to keep platform spending bounded.
const DAILY_LIMIT: Record<string, number> = { image: 50, video: 10, voice: 50 };

type Kind = "image" | "video" | "voice";
type Job = { id: string; workspace_id: string; kind: Kind; status: string; external_id: string | null; output_path: string | null; error: string | null; provider: string; model: string; prompt: string; created_at: string };

const replicateHeaders = (wait?: number) => ({
  Authorization: `Bearer ${REPLICATE_KEY()}`, "Content-Type": "application/json", ...(wait ? { Prefer: `wait=${wait}` } : {}),
});

async function replicateCreate(model: string, input: Record<string, unknown>, wait?: number) {
  const r = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
    method: "POST", headers: replicateHeaders(wait), body: JSON.stringify({ input }), signal: AbortSignal.timeout(90000),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`replicate ${r.status}: ${String(body?.detail ?? body?.error ?? "request failed").slice(0, 200)}`);
  return body as { id: string; status: string; output?: unknown; error?: string };
}

async function replicateGet(id: string) {
  const r = await fetch(`https://api.replicate.com/v1/predictions/${encodeURIComponent(id)}`, { headers: replicateHeaders(), signal: AbortSignal.timeout(20000) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`replicate ${r.status}`);
  return body as { id: string; status: string; output?: unknown; error?: string };
}

const firstUrl = (output: unknown): string | null =>
  typeof output === "string" ? output : Array.isArray(output) && typeof output[0] === "string" ? output[0] : null;

async function download(url: string): Promise<{ bytes: Uint8Array; type: string }> {
  const u = new URL(url);
  if (u.protocol !== "https:" || !/(^|\.)replicate\.(delivery|com)$/.test(u.hostname)) throw new Error("Unexpected output host");
  const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`download ${r.status}`);
  return { bytes: new Uint8Array(await r.arrayBuffer()), type: r.headers.get("content-type") ?? "application/octet-stream" };
}

async function store(job: Job, bytes: Uint8Array, contentType: string, ext: string) {
  const path = `${job.workspace_id}/media/${job.id}.${ext}`;
  const { error } = await db.storage.from("leah-attachments").upload(path, bytes, { contentType, upsert: true });
  if (error) throw error;
  return path;
}

async function update(id: string, patch: Partial<Job>) {
  const { data, error } = await db.from("leah_media_jobs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select("*").single();
  if (error) throw error;
  return data as Job;
}

const extFor = (type: string, fallback: string) =>
  type.includes("webp") ? "webp" : type.includes("png") ? "png" : type.includes("jpeg") ? "jpg" : type.includes("mp4") ? "mp4" : type.includes("mpeg") ? "mp3" : fallback;

async function runImage(job: Job): Promise<Job> {
  if (job.provider === "replicate") {
    try {
      const p = await replicateCreate(job.model, { prompt: job.prompt, output_format: "webp", aspect_ratio: "1:1" }, 60);
      let pred = p;
      for (let i = 0; i < 20 && !["succeeded", "failed", "canceled"].includes(pred.status); i++) {
        await new Promise((r) => setTimeout(r, 2000));
        pred = await replicateGet(p.id);
      }
      const url = pred.status === "succeeded" ? firstUrl(pred.output) : null;
      if (!url) throw new Error(pred.error || `image ${pred.status}`);
      const file = await download(url);
      const type = file.type.startsWith("image/") ? file.type : "image/webp";
      return await update(job.id, { status: "succeeded", external_id: pred.id, output_path: await store(job, file.bytes, type, extFor(type, "webp")) });
    } catch (error) {
      if (!OPENAI_KEY()) throw error;
      job = await update(job.id, { provider: "openai", model: OPENAI_IMAGE_MODEL(), error: `replicate: ${(error as Error).message}`.slice(0, 300) });
    }
  }
  const r = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST", headers: { Authorization: `Bearer ${OPENAI_KEY()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: job.model, prompt: job.prompt, size: "1024x1024", n: 1 }), signal: AbortSignal.timeout(120000),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`openai ${r.status}: ${String(body?.error?.message ?? "").slice(0, 200)}`);
  const b64 = body?.data?.[0]?.b64_json;
  if (typeof b64 !== "string") throw new Error("openai returned no image");
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return await update(job.id, { status: "succeeded", error: null, output_path: await store(job, bytes, "image/png", "png") });
}

async function startVideo(job: Job): Promise<Job> {
  const p = await replicateCreate(job.model, { prompt: job.prompt, prompt_optimizer: true });
  return await update(job.id, { status: "running", external_id: p.id });
}

async function pollVideo(job: Job): Promise<Job> {
  if (job.status !== "running" || !job.external_id) return job;
  const pred = await replicateGet(job.external_id);
  if (pred.status === "failed" || pred.status === "canceled") return await update(job.id, { status: "failed", error: (pred.error || pred.status).slice(0, 300) });
  if (pred.status !== "succeeded") return job;
  const url = firstUrl(pred.output);
  if (!url) return await update(job.id, { status: "failed", error: "video had no output" });
  const file = await download(url);
  return await update(job.id, { status: "succeeded", output_path: await store(job, file.bytes, "video/mp4", "mp4") });
}

async function runVoice(job: Job, voice: string): Promise<Job> {
  let bytes: Uint8Array;
  if (job.provider === "elevenlabs") {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(ELEVEN_VOICE())}`, {
      method: "POST", headers: { "xi-api-key": ELEVEN_KEY(), "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text: job.prompt, model_id: job.model }), signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) throw new Error(`elevenlabs ${r.status}`);
    bytes = new Uint8Array(await r.arrayBuffer());
  } else {
    const r = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST", headers: { Authorization: `Bearer ${OPENAI_KEY()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: job.model, voice: OPENAI_VOICES.has(voice) ? voice : "nova", input: job.prompt, response_format: "mp3" }),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      throw new Error(`openai ${r.status}: ${String(body?.error?.message ?? "").slice(0, 200)}`);
    }
    bytes = new Uint8Array(await r.arrayBuffer());
  }
  return await update(job.id, { status: "succeeded", output_path: await store(job, bytes, "audio/mpeg", "mp3") });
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
      const fresh = job.kind === "video" ? await pollVideo(job as Job).catch(async (e) => await update(job.id, { status: "failed", error: String((e as Error).message).slice(0, 300) })) : job as Job;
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

    let provider: string; let model: string;
    if (kind === "image") {
      if (REPLICATE_KEY()) { provider = "replicate"; model = IMAGE_MODEL(); }
      else if (OPENAI_KEY()) { provider = "openai"; model = OPENAI_IMAGE_MODEL(); }
      else return [503, { error: "No image provider key is configured" }];
    } else if (kind === "video") {
      if (!REPLICATE_KEY()) return [503, { error: "No video provider key is configured" }];
      provider = "replicate"; model = VIDEO_MODEL();
    } else {
      if (ELEVEN_KEY()) { provider = "elevenlabs"; model = ELEVEN_MODEL(); }
      else if (OPENAI_KEY()) { provider = "openai"; model = OPENAI_TTS_MODEL(); }
      else return [503, { error: "No voice provider key is configured" }];
    }

    let threadId: string | null = null;
    if (typeof body.thread_id === "string" && /^[0-9a-f-]{36}$/i.test(body.thread_id)) {
      const { data: t } = await db.from("leah_work_threads").select("id").eq("id", body.thread_id).eq("workspace_id", session.workspaceId).maybeSingle();
      threadId = t?.id ?? null;
    }
    if (!threadId) {
      const { data: t, error: threadError } = await db.from("leah_work_threads").insert({
        workspace_id: session.workspaceId, user_id: session.userId, title: prompt.replace(/s+/g, " ").slice(0, 80),
      }).select("id").single();
      if (threadError) throw threadError;
      threadId = t.id;
    } else {
      await db.from("leah_work_threads").update({ updated_at: new Date().toISOString() }).eq("id", threadId);
    }
    const { data: created, error: insertError } = await db.from("leah_media_jobs").insert({
      workspace_id: session.workspaceId, user_id: session.userId, thread_id: threadId, kind, prompt, provider, model, status: "queued",
    }).select("*").single();
    if (insertError) throw insertError;
    jobId = created.id;

    const job = created as Job;
    const result = kind === "image" ? await runImage(job)
      : kind === "video" ? await startVideo(job)
      : await runVoice(job, typeof media.voice === "string" ? media.voice : "nova");
    return [200, { ...view(result), thread_id: threadId }];
  } catch (error) {
    const message = error instanceof Error ? error.message : "LEAH media error";
    if (jobId) await db.from("leah_media_jobs").update({ status: "failed", error: message.slice(0, 300), updated_at: new Date().toISOString() }).eq("id", jobId);
    return [502, { error: message.slice(0, 300), id: jobId }];
  }
}
