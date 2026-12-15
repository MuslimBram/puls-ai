import { afterEach, describe, expect, it, vi } from "vitest";
import { handleLeahMedia } from "../../../../supabase/functions/_shared/leah-media";

const payload = (image_edit: string) => ({ action: "media", media: { kind: "image", prompt: "Remove the sign", image_edit } });
const session = { userId: "user", workspaceId: "workspace" };
const jpeg = btoa(String.fromCharCode(255, 216, 255, 1, 2, 3));

function fakeDb(count = 0) {
  const upload = vi.fn(async () => ({}));
  const writes: Array<{ table: string; value: Record<string, unknown> }> = [];
  const db = {
    storage: { from: () => ({ upload }) },
    from(table: string) {
      let patch: Record<string, unknown> = {};
      const query = {
        select: () => query, eq: () => query, gte: () => Promise.resolve({ count }), insert: (value: Record<string, unknown>) => { writes.push({ table, value }); return query; },
        update: (next: Record<string, unknown>) => { patch = next; return query; },
        single: async () => ({ data: table === "leah_work_threads" ? { id: "thread" } : {
          id: "job", kind: "image", workspace_id: session.workspaceId, status: "queued", ...patch,
        } }),
      };
      return query;
    },
  };
  return { db, upload, writes };
}
const enable = () => vi.stubGlobal("Deno", { env: { get: () => "mock-key" } });
afterEach(() => vi.unstubAllGlobals());

describe("LEAH Studio image edit", () => {
  it("does not use a default platform key when opt-in is disabled", async () => {
    vi.stubGlobal("Deno", { env: { get: (name: string) => name === "OPENAI_API_KEY" ? "old-key" : undefined } });
    expect((await handleLeahMedia(fakeDb().db, session, payload(jpeg)))[0]).toBe(503);
  });
  it("rejects non-JPEG data and exhausted quota", async () => {
    enable();
    expect((await handleLeahMedia(fakeDb().db, session, payload(btoa("not a JPEG"))))[0]).toBe(400);
    expect((await handleLeahMedia(fakeDb(50).db, session, payload(jpeg)))[0]).toBe(429);
  });
  it("makes one multipart edit request without writing the source, prompt or output to workspace storage", async () => {
    enable();
    const { db, upload, writes } = fakeDb();
    vi.stubGlobal("AbortSignal", { timeout: () => undefined });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{ b64_json: btoa("mock PNG") }] })));
    vi.stubGlobal("fetch", fetchMock);
    const result = await handleLeahMedia(db, session, payload(jpeg));
    expect(result[0]).toBe(200);
    expect(result[1]).toMatchObject({ status: "succeeded", image_base64: btoa("mock PNG") });
    expect(writes).toEqual([expect.objectContaining({ table: "leah_media_jobs", value: expect.objectContaining({ prompt: "LEAH Studio image edit", thread_id: null }) })]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, params] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/images/edits");
    expect((params.body as FormData).get("quality")).toBe("low");
    expect(upload).not.toHaveBeenCalled();
  });
});
