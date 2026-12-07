import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { supabase } from "@/integrations/supabase/client";

type ProviderBinding = {
  provider: string;
  model: string;
  status: string;
  validation_status: string;
  validation_error_code: string | null;
  last_validated_at: string | null;
  credential_hint: string | null;
  credential_version: number | null;
  credential_status: string | null;
};

type LeahSessionResponse = {
  session_token?: string;
  role?: string;
  expires_at?: string;
  error?: string;
};

type ProviderListResponse = {
  providers?: ProviderBinding[];
};

type ProviderTestResponse = {
  ok: boolean;
  provider: string;
  model: string;
  latency_ms?: number;
};

const PROVIDER_OPTIONS = [
  { id: "openai", label: "OpenAI", model: "gpt-4o-mini" },
  { id: "anthropic", label: "Anthropic", model: "claude-sonnet-5-5" },
  { id: "gemini", label: "Google Gemini", model: "gemini-flash-latest" },
  { id: "deepseek", label: "DeepSeek", model: "deepseek-flash" },
  { id: "kimi", label: "Kimi", model: "kimi-for-coding" },
  { id: "zai", label: "Z.ai", model: "glm-4.7-flash" },
  { id: "groq", label: "Groq", model: "openai/gpt-oss-120b" },
  { id: "cerebras", label: "Cerebras", model: "gpt-oss-120b" },
  { id: "openrouter", label: "OpenRouter (hundreds of models)", model: "openrouter/auto" },
  { id: "mistral", label: "Mistral", model: "mistral-small-latest" },
  { id: "xai", label: "xAI Grok", model: "grok-3-mini" },
  { id: "fireworks", label: "Fireworks", model: "accounts/fireworks/models/gpt-oss-120b" },
] as const;
const DEFAULT_MODEL = "gpt-4o-mini";

async function getFunctionError(error: unknown, fallback: string) {
  const context = (error as { context?: Response } | null)?.context;

  if (context && typeof context.clone === "function") {
    try {
      const payload = (await context.clone().json()) as { error?: string };
      if (payload.error) return payload.error;
    } catch {
      // Fall through to the safe client error.
    }
  }

  return error instanceof Error && error.message ? error.message : fallback;
}

async function invokeLeahAccount<T>(
  sessionToken: string,
  body: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.functions.invoke("leah-account", {
    body,
    headers: { "X-Leah-Session": sessionToken },
  });

  if (error) {
    throw new Error(await getFunctionError(error, "LEAH request failed"));
  }

  return data as T;
}

function formatValidatedAt(value: string | null) {
  if (!value) return "Not tested yet";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function validationBadge(binding: ProviderBinding | null) {
  if (!binding) return <Badge variant="secondary">Not configured</Badge>;
  if (binding.validation_status === "valid") {
    return <Badge className="bg-emerald-600 hover:bg-emerald-600">Validated</Badge>;
  }
  if (binding.validation_status === "invalid") {
    return <Badge variant="destructive">Invalid</Badge>;
  }
  return <Badge variant="outline">{binding.validation_status || "Pending"}</Badge>;
}

export default function LeahProviderSettings() {
  const { workspace, loading: workspaceLoading } = useWorkspace();
  const apiKeyRef = useRef<HTMLInputElement>(null);
  // Starts empty: the person picks which AI to connect.
  const [providerId, setProviderId] = useState("");
  const [model, setModel] = useState("");
  const [connected, setConnected] = useState<ProviderBinding[]>([]);
  const providerRef = useRef("");
  const [leahSessionToken, setLeahSessionToken] = useState<string | null>(null);
  const [leahRole, setLeahRole] = useState<string | null>(null);
  const [binding, setBinding] = useState<ProviderBinding | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  const readProvider = useCallback(async (sessionToken: string, requestedProvider = providerRef.current) => {
    const list = await invokeLeahAccount<ProviderListResponse>(sessionToken, {
      action: "provider.list",
    });
    setConnected(list.providers ?? []);
    const selected = list.providers?.find((item) => item.provider === requestedProvider) ?? null;
    providerRef.current = requestedProvider;
    setProviderId(requestedProvider);
    setBinding(selected);
    if (selected?.model) setModel(selected.model);
  }, []);

  const chooseProvider = (next: string) => {
    providerRef.current = next;
    setProviderId(next);
    const existing = connected.find((item) => item.provider === next) ?? null;
    setBinding(existing);
    setModel(existing?.model ?? PROVIDER_OPTIONS.find((item) => item.id === next)?.model ?? "");
    setSuccessMessage(null);
    setErrorMessage(null);
  };

  const initialize = useCallback(async () => {
    if (workspaceLoading) return;
    if (!workspace?.id) {
      setLoading(false);
      setErrorMessage("No active workspace is available.");
      return;
    }

    setLoading(true);
    setErrorMessage(null);

    try {
      const { data, error } = await supabase.functions.invoke<LeahSessionResponse>(
        "leah-session",
        { body: { workspace_id: workspace.id, mode: "direct" } },
      );

      if (error) {
        throw new Error(await getFunctionError(error, "Could not open a secure LEAH session"));
      }
      if (!data?.session_token) {
        throw new Error(data?.error || "Could not open a secure LEAH session");
      }

      setLeahSessionToken(data.session_token);
      setLeahRole(data.role ?? null);
      await readProvider(data.session_token);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not load provider settings");
    } finally {
      setLoading(false);
    }
  }, [readProvider, workspace?.id, workspaceLoading]);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  const handleSaveAndTest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const apiKey = apiKeyRef.current?.value.trim() ?? "";

    if (!leahSessionToken) {
      setErrorMessage("The secure LEAH session is unavailable. Reload this page and try again.");
      return;
    }
    if (apiKey.length < 8) {
      setErrorMessage("Enter the provider API key you copied from the provider dashboard.");
      return;
    }

    setSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setLastLatencyMs(null);
    let saved = false;

    try {
      await invokeLeahAccount(leahSessionToken, {
        action: "provider.save",
        provider: providerId,
        model: model.trim() || DEFAULT_MODEL,
        api_key: apiKey,
      });
      saved = true;

      const test = await invokeLeahAccount<ProviderTestResponse>(leahSessionToken, {
        action: "provider.test",
        provider: providerId,
      });
      setLastLatencyMs(test.latency_ms ?? null);
      await readProvider(leahSessionToken);
      setSuccessMessage("Provider was saved in Vault and the live connection test passed.");
    } catch (error) {
      if (saved) {
        await readProvider(leahSessionToken).catch(() => undefined);
      }
      const detail = error instanceof Error ? error.message : "Unknown provider error";
      setErrorMessage(
        saved
          ? `The key was saved, but the live connection test failed: ${detail}`
          : `The provider key was not saved: ${detail}`,
      );
    } finally {
      if (apiKeyRef.current) apiKeyRef.current.value = "";
      setSaving(false);
    }
  };

  const handleRetest = async () => {
    if (!leahSessionToken || !binding) return;

    setTesting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setLastLatencyMs(null);

    try {
      const test = await invokeLeahAccount<ProviderTestResponse>(leahSessionToken, {
        action: "provider.test",
        provider: providerId,
      });
      setLastLatencyMs(test.latency_ms ?? null);
      await readProvider(leahSessionToken);
      setSuccessMessage("The live provider connection test passed.");
    } catch (error) {
      await readProvider(leahSessionToken).catch(() => undefined);
      setErrorMessage(
        `The live connection test failed: ${error instanceof Error ? error.message : "Unknown provider error"}`,
      );
    } finally {
      setTesting(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">LEAH provider settings</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Configure workspace-owned AI provider connections for live LEAH inference.
          </p>
        </div>

        <Alert>
          <ShieldCheck className="h-4 w-4" />
          <AlertTitle>Owner-controlled secret path</AlertTitle>
          <AlertDescription>
            The key is sent directly to the protected LEAH account function and stored in
            Supabase Vault. It is never shown again or persisted in browser storage.
          </AlertDescription>
        </Alert>

        <Alert>
          <KeyRound className="h-4 w-4" />
          <AlertTitle>Përdorni AI-në që e keni paguar vetë</AlertTitle>
          <AlertDescription>
            Lidhni me LEAH llogarinë tuaj te OpenAI, Anthropic, Gemini ose një AI tjetër: pagesa bëhet
            drejtpërdrejt te ofruesi, veç nga Pulse AI. Nëse një AI mbetet pa kredite ose çelësi nuk punon,
            LEAH kalon vetë te AI-ja tjetër që keni lidhur, pa e ndërprerë punën, dhe pronari e adminët
            marrin njoftim.
          </AlertDescription>
        </Alert>

        {errorMessage && (
          <Alert variant="destructive" aria-live="assertive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Provider action failed</AlertTitle>
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}

        {successMessage && (
          <Alert aria-live="polite" className="border-emerald-500/40">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <AlertTitle>Connection verified</AlertTitle>
            <AlertDescription>
              {successMessage}
              {lastLatencyMs !== null ? ` Latency: ${lastLatencyMs} ms.` : ""}
            </AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="h-5 w-5" />
                  {providerId ? `${PROVIDER_OPTIONS.find((item) => item.id === providerId)?.label ?? providerId} BYOK` : "Connect an AI with your API key"}
                </CardTitle>
                <CardDescription className="mt-1">
                  Workspace: {workspace?.name ?? "Unavailable"}
                  {leahRole ? ` · LEAH role: ${leahRole}` : ""}
                </CardDescription>
              </div>
              {loading ? <Badge variant="outline">Loading…</Badge> : providerId ? validationBadge(binding) : null}
            </div>
          </CardHeader>

          <CardContent className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="leah-provider">AI provider</Label>
              {connected.length > 0 && <div className="flex flex-wrap gap-2">
                <span className="text-xs text-muted-foreground">Connected:</span>
                {connected.map((item) => <button key={item.provider} type="button" onClick={() => chooseProvider(item.provider)} className={`rounded-full border px-3 py-1 text-xs ${providerId === item.provider ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted"}`}>
                  {PROVIDER_OPTIONS.find((o) => o.id === item.provider)?.label ?? item.provider} · {item.validation_status === "valid" ? "✓" : item.validation_status}
                </button>)}
              </div>}
              <select id="leah-provider" value={providerId} onChange={(event) => chooseProvider(event.target.value)} disabled={loading || saving} className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                <option value="" disabled>Choose an AI provider to connect…</option>
                {PROVIDER_OPTIONS.map((item) => <option key={item.id} value={item.id}>{item.label}{connected.some((c) => c.provider === item.id) ? " (connected)" : ""}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">Çelësi ruhet në Vault të workspace-it dhe përdoret nga Pulse AI vetëm pasi testi live të jetë valid.</p>
            </div>
            {binding && (
              <div className="grid gap-3 rounded-lg border bg-muted/30 p-4 text-sm sm:grid-cols-2">
                <div>
                  <p className="text-muted-foreground">Credential</p>
                  <p className="font-medium">{binding.credential_hint ?? "Stored securely"}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Model</p>
                  <p className="font-medium">{binding.model}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Last validation</p>
                  <p className="font-medium">{formatValidatedAt(binding.last_validated_at)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Credential version</p>
                  <p className="font-medium">{binding.credential_version ?? "—"}</p>
                </div>
              </div>
            )}

            {providerId && <form className="space-y-4" onSubmit={handleSaveAndTest}>
              <div className="space-y-2">
                <Label htmlFor="leah-provider-model">Provider model</Label>
                <Input
                  id="leah-provider-model"
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  autoComplete="off"
                  disabled={loading || saving}
                />
                <p className="text-xs text-muted-foreground">
                  The recommended default is {PROVIDER_OPTIONS.find((item) => item.id === providerId)?.model ?? DEFAULT_MODEL}.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="leah-openai-api-key">
                  {binding ? "Replacement provider API key" : "provider API key"}
                </Label>
                <Input
                  ref={apiKeyRef}
                  id="leah-provider-api-key"
                  name="provider-api-key"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  spellCheck={false}
                  disabled={loading || saving}
                  placeholder="Paste the key only here"
                />
                <p className="text-xs text-muted-foreground">
                  Saving rotates the existing workspace credential. The live test makes a
                  minimal provider request and may incur a small provider charge.
                </p>
              </div>

              <div className="flex flex-wrap gap-3">
                <Button type="submit" disabled={loading || saving || !leahSessionToken}>
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {binding ? "Rotate key & test" : "Save in Vault & test"}
                </Button>
                {binding && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleRetest}
                    disabled={loading || saving || testing || !leahSessionToken}
                  >
                    {testing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Test existing connection
                  </Button>
                )}
                {!loading && !leahSessionToken && (
                  <Button type="button" variant="outline" onClick={() => void initialize()}>
                    Reopen secure session
                  </Button>
                )}
              </div>
            </form>}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
