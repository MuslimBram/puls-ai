// One model turn with tools, for the providers that support tool use in LEAH
// (Anthropic Messages API and OpenAI Chat Completions). The transcript is kept
// in the provider's own message format so a paused loop can be resumed after
// the user confirms a write action.
import { ProviderKnownError, ProviderUnknownOutcomeError, type ProviderUsage } from "./leah-provider-client.ts";

export type ToolProvider = "anthropic" | "openai";
export type ToolSpec = { name: string; description: string; inputSchema: Record<string, unknown> };
export type ToolCall = { id: string; name: string; arguments: Record<string, unknown> };
export type StepResult = {
  text: string;
  toolCall: ToolCall | null;
  assistantMessage: unknown;
  usage: ProviderUsage;
  providerRequestId: string | null;
  finishReason: string | null;
};

export function isToolProvider(provider: string): provider is ToolProvider {
  return provider === "anthropic" || provider === "openai";
}

export function initialMessages(_provider: ToolProvider, user: string): unknown[] {
  return [{ role: "user", content: user }];
}

function statusCode(status: number) {
  if (status === 400) return "bad_request";
  if (status === 401) return "invalid_credential";
  if (status === 402) return "payment_required";
  if (status === 403) return "forbidden";
  if (status === 404) return "model_or_endpoint_not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "provider_5xx";
  return "provider_http_error";
}

function n(v: unknown): number | null { return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null; }
function usageOf(a: unknown, b: unknown): ProviderUsage {
  const inputTokens = n(a), outputTokens = n(b);
  const totalTokens = inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null;
  return { inputTokens, outputTokens, totalTokens, usageSource: inputTokens !== null || outputTokens !== null ? "provider" : "unavailable" };
}
export function addUsage(a: ProviderUsage, b: ProviderUsage): ProviderUsage {
  const add = (x: number | null, y: number | null) => x === null && y === null ? null : (x ?? 0) + (y ?? 0);
  const inputTokens = add(a.inputTokens, b.inputTokens), outputTokens = add(a.outputTokens, b.outputTokens);
  return { inputTokens, outputTokens, totalTokens: add(a.totalTokens, b.totalTokens), usageSource: a.usageSource === "provider" || b.usageSource === "provider" ? "provider" : "unavailable" };
}

async function post(provider: ToolProvider, url: string, headers: Record<string, string>, body: unknown, timeoutMs: number, fetcher: typeof fetch) {
  let response: Response;
  try {
    response = await fetcher(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new ProviderUnknownOutcomeError(provider);
  }
  if (!response.ok) throw new ProviderKnownError(provider, response.status, statusCode(response.status));
  let data: Record<string, unknown>;
  try {
    data = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
  } catch {
    throw new ProviderUnknownOutcomeError(provider, "unreadable successful provider response");
  }
  const requestId = response.headers.get("x-request-id") ?? response.headers.get("request-id");
  return { data, requestId };
}

function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const v = JSON.parse(raw || "{}");
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
    } catch { /* fall through */ }
  }
  return {};
}

export async function toolStep(input: {
  provider: ToolProvider; apiKey: string; model: string; system: string;
  messages: unknown[]; tools: ToolSpec[]; timeoutMs?: number; fetcher?: typeof fetch;
}): Promise<StepResult> {
  const timeout = input.timeoutMs ?? 30_000;
  const fetcher = input.fetcher ?? fetch;
  if (input.provider === "anthropic") {
    const body: Record<string, unknown> = { model: input.model, max_tokens: 8192, system: input.system, messages: input.messages };
    if (input.tools.length) {
      body.tools = input.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
      // One tool call per turn keeps confirmation simple and unambiguous.
      body.tool_choice = { type: "auto", disable_parallel_tool_use: true };
    }
    const { data, requestId } = await post("anthropic", "https://api.anthropic.com/v1/messages",
      { "x-api-key": input.apiKey, "anthropic-version": "2023-06-01" }, body, timeout, fetcher);
    const blocks = Array.isArray(data.content) ? data.content as Record<string, unknown>[] : [];
    const text = blocks.filter((b) => b?.type === "text").map((b) => String(b.text ?? "")).join("\n").trim();
    const use = blocks.find((b) => b?.type === "tool_use");
    const u = (data.usage && typeof data.usage === "object" ? data.usage : {}) as Record<string, unknown>;
    return {
      text,
      toolCall: use ? { id: String(use.id), name: String(use.name), arguments: parseArgs(use.input) } : null,
      assistantMessage: { role: "assistant", content: blocks },
      usage: usageOf(u.input_tokens, u.output_tokens),
      providerRequestId: requestId,
      finishReason: typeof data.stop_reason === "string" ? data.stop_reason : null,
    };
  }
  const body: Record<string, unknown> = {
    model: input.model, stream: false,
    messages: [{ role: "system", content: input.system }, ...input.messages],
  };
  if (input.tools.length) {
    body.tools = input.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
    body.parallel_tool_calls = false;
  }
  const { data, requestId } = await post("openai", "https://api.openai.com/v1/chat/completions",
    { Authorization: `Bearer ${input.apiKey}` }, body, timeout, fetcher);
  const choice = (Array.isArray(data.choices) ? data.choices[0] : undefined) as Record<string, unknown> | undefined;
  const message = (choice?.message ?? {}) as Record<string, unknown>;
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls as Record<string, unknown>[] : [];
  const first = calls.find((c) => c?.type === "function" || c?.function);
  const fn = (first?.function ?? {}) as Record<string, unknown>;
  const u = (data.usage && typeof data.usage === "object" ? data.usage : {}) as Record<string, unknown>;
  // Keep only the first call in the transcript: every call listed must be answered.
  const assistantMessage: Record<string, unknown> = { role: "assistant", content: typeof message.content === "string" ? message.content : null };
  if (first) assistantMessage.tool_calls = [first];
  return {
    text: typeof message.content === "string" ? message.content.trim() : "",
    toolCall: first ? { id: String(first.id), name: String(fn.name ?? ""), arguments: parseArgs(fn.arguments) } : null,
    assistantMessage,
    usage: usageOf(u.prompt_tokens, u.completion_tokens),
    providerRequestId: requestId,
    finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
  };
}

/** Appends the assistant turn and the tool's answer to the transcript. */
export function withToolResult(provider: ToolProvider, messages: unknown[], assistantMessage: unknown, call: ToolCall, result: string, isError: boolean): unknown[] {
  if (provider === "anthropic") {
    return [...messages, assistantMessage, {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: call.id, content: result, ...(isError ? { is_error: true } : {}) }],
    }];
  }
  return [...messages, assistantMessage, { role: "tool", tool_call_id: call.id, content: isError ? `Error: ${result}` : result }];
}
