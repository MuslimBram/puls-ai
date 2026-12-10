import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const router = readFileSync(
  join(process.cwd(), "supabase", "functions", "ai-router", "index.ts"),
  "utf-8",
);

describe("AI router reserve providers (OpenRouter, Cerebras, Grok)", () => {
  it("registers OpenRouter and Cerebras as OpenAI-compatible providers with their own secrets", () => {
    expect(router).toContain('endpoint: "https://openrouter.ai/api/v1/chat/completions"');
    expect(router).toContain('keyEnv: "OPENROUTER_API_KEY"');
    expect(router).toContain('endpoint: "https://api.cerebras.ai/v1/chat/completions"');
    expect(router).toContain('keyEnv: "CEREBRAS_API_KEY"');
    expect(router).toContain('keyEnv: "GROK_API_KEY"');
  });

  it("orders reserves Cerebras, OpenRouter, Grok", () => {
    expect(router).toContain(
      'RESERVE_PROVIDERS: readonly ProviderKey[] = ["CEREBRAS_RESERVE", "OPENROUTER_RESERVE", "GROK_FAST"]',
    );
  });

  it("adds a reserve only when its key is configured, after the capped task chain", () => {
    const fn = router.slice(router.indexOf("function buildCandidateChain"));
    const end = fn.indexOf("\n}\n");
    const body = fn.slice(0, end);
    expect(body).toContain("chain.slice(0, TOTAL_PROVIDER_BUDGET)");
    expect(body).toContain("providerHasKey(k)");
    expect(body).toContain("!base.includes(k)");
    expect(body.indexOf("...base")).toBeLessThan(body.indexOf("...reserves"));
  });

  it("uses the reserve-aware chain in automatic routing", () => {
    expect(router).toContain("const configuredChain = buildCandidateChain(routeConfig.chain);");
  });

  it("keeps reserves out of the static route chains and out of the free allowance", () => {
    const start = router.indexOf("const ROUTE_CHAINS");
    const end = router.indexOf("// ── RETRY BUDGET");
    const chains = router.slice(start, end);
    expect(chains).not.toMatch(/CEREBRAS_RESERVE|OPENROUTER_RESERVE|GROK_FAST/);
    const free = router.slice(router.indexOf("const FREE_ALLOWANCE_PROVIDERS"), router.indexOf("function paidFallbackConfig"));
    expect(free).not.toMatch(/CEREBRAS_RESERVE|OPENROUTER_RESERVE|GROK_FAST/);
  });

  it("allows explicit provider selection by name", () => {
    expect(router).toContain('cerebras: "CEREBRAS_RESERVE", openrouter: "OPENROUTER_RESERVE"');
  });
});

describe("Grok key fallback", () => {
  it("reads XAI_API_KEY when GROK_API_KEY is not set", () => {
    expect(router).toContain('keyEnv: "GROK_API_KEY", keyEnvFallback: "XAI_API_KEY"');
  });
});
