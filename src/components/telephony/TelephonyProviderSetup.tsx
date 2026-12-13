import { TelephonyProviderComparison } from "@/components/telephony/TelephonyProviderComparison";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBusinessProfiles } from "@/hooks/useBusinessProfile";
import { useChannels } from "@/hooks/useChannels";
import { useFeatureGating } from "@/hooks/useFeatureGating";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import {
  CheckCircle2, AlertCircle, Loader2, Copy, ArrowRight, ArrowLeft,
  ExternalLink, Shield, Phone, Headphones, Eye, EyeOff, Zap, Settings2,
} from "lucide-react";

// All providers have a backend implementation: Twilio via the twilio-*
// functions, Telnyx / Plivo / Vonage / Custom SIP via telephony-webhook.
// The in-browser softphone and the AI voice receptionist remain Twilio-only.
const VOIP_PROVIDERS = [
  { value: "twilio", label: "Twilio", docsUrl: "https://console.twilio.com/", available: true },
  { value: "telnyx", label: "Telnyx", docsUrl: "https://portal.telnyx.com/", available: true },
  { value: "plivo", label: "Plivo", docsUrl: "https://console.plivo.com/", available: true },
  { value: "vonage", label: "Vonage (Nexmo)", docsUrl: "https://dashboard.nexmo.com/", available: true },
  { value: "custom_sip", label: "Custom SIP (local operator)", docsUrl: "", available: true },
];

type CredField = { key: string; label: string; type: "text" | "password" | "textarea" | "select"; required: boolean; placeholder?: string; help?: string; options?: { value: string; label: string }[] };

const VOICE_FIELDS: CredField[] = [
  { key: "voice_language", label: "Call language", type: "select", required: false, options: [
    { value: "sq-AL", label: "Shqip (sq-AL)" }, { value: "en-GB", label: "English (en-GB)" }, { value: "en-US", label: "English (en-US)" },
    { value: "it-IT", label: "Italiano" }, { value: "de-DE", label: "Deutsch" }, { value: "el-GR", label: "Ελληνικά" },
  ], help: "Language of IVR prompts. Telnyx speaks natural Albanian (Azure sq-AL voices)." },
  { key: "voice_dialect", label: "Albanian register (AI wording)", type: "select", required: false, options: [
    { value: "standard", label: "Standard Albanian" }, { value: "gheg", label: "Gheg (North / Kosovo)" }, { value: "tosk", label: "Tosk (South)" },
  ], help: "Changes vocabulary and phrasing of AI replies. The synthetic voice accent stays standard Albanian." },
  { key: "tts_voice", label: "TTS voice (optional)", type: "text", required: false, placeholder: "e.g. Azure.sq-AL-IlirNeural", help: "Leave empty for the default voice of the provider." },
  { key: "forwarded_from_number", label: "Number your customers dial (optional)", type: "text", required: false, placeholder: "+3556XXXXXXX", help: "If your public number stays with your operator (e.g. One, Vodafone), set call forwarding from it to the line number above, and enter it here so the line is labelled." },
  { key: "agent_forward_number", label: "Forward calls to (phone/SIP)", type: "text", required: false, placeholder: "+3556XXXXXXX", help: "Used when no agent has a SIP extension online (providers without browser softphone)." },
];

const STEPS = ["Provider", "Credentials", "Webhook", "Verify"] as const;
type Step = (typeof STEPS)[number];

export const TelephonyProviderSetup = () => {
  const { channels } = useChannels();
  const { workspace } = useWorkspace();
  const { data: businesses = [], isLoading: businessesLoading } = useBusinessProfiles();
  const { checkLimit } = useFeatureGating();
  const channelQuota = checkLimit("channels", channels.length);
  const queryClient = useQueryClient();
  // A workspace can connect several lines: one per number or provider account.
  const voipLines = channels.filter((c) => c.channel_type === "voip" && c.is_enabled !== false);

  // Correct Twilio webhook URLs — DO NOT mix up voice and SMS
  const baseUrl = import.meta.env.VITE_SUPABASE_URL + "/functions/v1";
  const TWILIO_WEBHOOKS = {
    voice_inbound:           `${baseUrl}/twilio-inbound-call`,
    voice_status_callback:   `${baseUrl}/twilio-status-callback`,
    sms_inbound:             `${baseUrl}/sms-webhook`,
    voice_ai_relay:          `${baseUrl}/voice-ai-relay`,  // ConversationRelay (voice_ai_enabled=true only)
  };
  const [step, setStep] = useState<Step>("Provider");
  const [provider, setProvider] = useState("");
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [showPassword, setShowPassword] = useState<Record<string, boolean>>({});
  const [verifyResult, setVerifyResult] = useState<{ ok: boolean; detail?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [showForm, setShowForm] = useState(false);
  // null = connect a new line; otherwise the id of the line being reconfigured
  const [targetLineId, setTargetLineId] = useState<string | null>(null);
  const [selectedBusinessId, setSelectedBusinessId] = useState("");
  const businessId = businesses.length === 1 ? businesses[0].id : selectedBusinessId;
  const canAddLine = !channelQuota.isAtLimit;

  const startForm = (lineId: string | null) => {
    setTargetLineId(lineId);
    setSelectedBusinessId("");
    setProvider("");
    setCreds({});
    setVerifyResult(null);
    setWebhooks(null);
    setDone(false);
    setStep("Provider");
    setShowForm(true);
  };

  const stepIndex = STEPS.indexOf(step);
  const selectedProvider = VOIP_PROVIDERS.find((p) => p.value === provider);
  const webhookUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/twilio-inbound-call`;

  const getCredFields = (): CredField[] => {
    if (provider === "twilio") return [
      { key: "account_sid", label: "Account SID", type: "text", required: true, placeholder: "ACxxxxxxxx" },
      { key: "auth_token", label: "Auth Token", type: "password", required: true, placeholder: "Your auth token" },
      { key: "twiml_app_sid", label: "TwiML App SID", type: "text", required: false, placeholder: "APxxxxxxxx", help: "Required for browser-based calling" },
      { key: "api_key_sid", label: "API Key SID (for WebRTC)", type: "text", required: false, placeholder: "SKxxxxxxxx", help: "Twilio API Key SID — required for browser calling. Create at console.twilio.com/project/api-keys" },
      { key: "api_key_secret", label: "API Key Secret (for WebRTC)", type: "password", required: false, placeholder: "Your API Key Secret", help: "Never shown after saving. Required for browser calling." },
      { key: "phone_number", label: "Phone Number", type: "text", required: true, placeholder: "+1234567890" },
      ...VOICE_FIELDS,
    ];
    if (provider === "telnyx") return [
      { key: "api_key", label: "API Key (v2)", type: "password", required: true, placeholder: "KEYxxxxxxxx", help: "Telnyx Portal → API Keys" },
      { key: "texml_application_id", label: "TeXML Application ID", type: "text", required: true, placeholder: "1234567890", help: "Telnyx Portal → Voice → TeXML Applications. Assign your number to this application." },
      { key: "phone_number", label: "Phone Number", type: "text", required: true, placeholder: "+3556XXXXXXX" },
      { key: "public_key", label: "Webhook public key (optional)", type: "text", required: false, help: "Telnyx Portal → Keys & Credentials → Public Key. Enables ed25519 signature checks." },
      ...VOICE_FIELDS,
    ];
    if (provider === "plivo") return [
      { key: "auth_id", label: "Auth ID", type: "text", required: true, placeholder: "MAxxxxxxxx" },
      { key: "auth_token", label: "Auth Token", type: "password", required: true },
      { key: "phone_number", label: "Phone Number", type: "text", required: true, placeholder: "+14155551234" },
      ...VOICE_FIELDS,
    ];
    if (provider === "vonage") return [
      { key: "api_key", label: "API Key", type: "text", required: true },
      { key: "api_secret", label: "API Secret", type: "password", required: true },
      { key: "application_id", label: "Voice Application ID", type: "text", required: true, help: "Dashboard → Applications → your Voice application" },
      { key: "private_key", label: "Application private key (PEM)", type: "textarea", required: true, placeholder: "-----BEGIN PRIVATE KEY-----", help: "Downloaded when the application was created. Stored encrypted." },
      { key: "signature_secret", label: "Signature secret (optional)", type: "password", required: false, help: "Enables signed-webhook (JWT) verification." },
      { key: "phone_number", label: "Phone Number", type: "text", required: true, placeholder: "+447700900000" },
      ...VOICE_FIELDS,
    ];
    if (provider === "custom_sip") return [
      { key: "sip_server", label: "SIP Server (your operator)", type: "text", required: true, placeholder: "sip.operator.al" },
      { key: "sip_port", label: "SIP Port", type: "text", required: false, placeholder: "5060" },
      { key: "sip_username", label: "SIP Username", type: "text", required: false },
      { key: "sip_password", label: "SIP Password", type: "password", required: false },
      { key: "sip_domain", label: "SIP Domain", type: "text", required: false },
      { key: "phone_number", label: "Your number (caller ID)", type: "text", required: true, placeholder: "+3554XXXXXXX" },
      { key: "bridge_provider", label: "Bridge (carries the SIP trunk)", type: "select", required: true, options: [
        { value: "telnyx", label: "Telnyx (recommended, speaks Albanian)" }, { value: "twilio", label: "Twilio (browser softphone)" },
      ], help: "Pulse AI runs in the cloud and cannot answer SIP directly; a programmable carrier bridges your operator's trunk." },
      ...(creds.bridge_provider === "twilio"
        ? [
          { key: "account_sid", label: "Twilio Account SID", type: "text" as const, required: true },
          { key: "auth_token", label: "Twilio Auth Token", type: "password" as const, required: true },
        ]
        : [
          { key: "api_key", label: "Telnyx API Key", type: "password" as const, required: true },
          { key: "texml_application_id", label: "Telnyx TeXML Application ID", type: "text" as const, required: true },
        ]),
      ...VOICE_FIELDS,
    ];
    return [];
  };

  const canNext = () => {
    if (step === "Provider") return Boolean(provider && (targetLineId || (canAddLine && businessId)));
    if (step === "Credentials") return getCredFields().filter((f) => f.required).every((f) => creds[f.key]?.trim());
    return true;
  };

  const goNext = () => {
    const idx = STEPS.indexOf(step);
    if (idx < STEPS.length - 1) setStep(STEPS[idx + 1]);
  };
  const goBack = () => {
    const idx = STEPS.indexOf(step);
    if (idx > 0) setStep(STEPS[idx - 1]);
  };

  const [webhooks, setWebhooks] = useState<Record<string, string> | null>(null);

  const handleSave = async () => {
    setSaving(true);
    try {
      // SECURITY: Credentials are verified with the provider and encrypted
      // server-side. The browser never calls the provider API or keeps secrets.
      if (!workspace?.id) throw new Error("Select a workspace before connecting telephony.");
      if (!targetLineId && (!canAddLine || !businessId)) {
        throw new Error("Select a business and check the workspace channel limit.");
      }
      const { data: session } = await supabase.auth.getSession();
      if (!session?.session?.access_token) throw new Error("Not authenticated");
      const fields = getCredFields();
      const lineTarget = targetLineId
        ? { channel_id: targetLineId }
        : { add_line: true, business_id: businessId };
      const payload = provider === "twilio"
        ? {
          action: "save",
          workspace_id: workspace.id,
          provider,
          channel_type: "voip",
          ...lineTarget,
          account_sid: creds.account_sid,
          auth_token: creds.auth_token,
          phone_number: creds.phone_number,
          twiml_app_sid: creds.twiml_app_sid,
          api_key_sid: creds.api_key_sid,
          api_key_secret: creds.api_key_secret,
          voice_language: creds.voice_language || "sq-AL",
          voice_dialect: creds.voice_dialect || "standard",
          tts_voice: creds.tts_voice,
          agent_forward_number: creds.agent_forward_number,
          forwarded_from_number: creds.forwarded_from_number,
        }
        : {
          action: "save",
          workspace_id: workspace.id,
          provider,
          channel_type: "voip",
          ...lineTarget,
          credentials: Object.fromEntries(
            fields.map((f) => [f.key, f.type === "select" ? (creds[f.key] || f.options?.[0]?.value || "") : (creds[f.key] || "")]),
          ),
        };
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/save-channel-credentials`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.session.access_token}`,
            apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          },
          body: JSON.stringify(payload),
        }
      );
      const result = await res.json();
      if (!res.ok || !result.ok) throw new Error(result.detail ?? result.error ?? "Failed to save");
      setVerifyResult({ ok: true, detail: result.verification_detail ?? "Verified" });
      if (result.webhooks) setWebhooks(result.webhooks as Record<string, string>);
      setDone(true);
      setCreds({});
      setShowPassword({});
      setShowForm(false);
      queryClient.invalidateQueries({ queryKey: ["channels"] });
      queryClient.invalidateQueries({ queryKey: ["connected-channels"] });
      queryClient.invalidateQueries({ queryKey: ["voip-config"] });
      toast.success(`${selectedProvider?.label ?? "Provider"} credentials saved and verified securely`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to save configuration";
      toast.error(msg);
      setVerifyResult({ ok: false, detail: msg });
    } finally {
      setSaving(false);
    }
  };

  const copyWebhook = () => {
    navigator.clipboard.writeText(webhookUrl);
    toast.success("Webhook URL copied");
  };

  if (!showForm && (done || voipLines.length > 0)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Headphones className="h-5 w-5 text-primary" />
            Telephony Lines
          </CardTitle>
          <CardDescription>
            Each number or provider account uses one workspace connection. {channelQuota.label}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {voipLines.map((line) => {
            return (
              <div key={line.id} className="flex items-center gap-3 rounded-lg border border-border p-3" data-testid="telephony-line">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[hsl(var(--chart-2))]/10">
                  <CheckCircle2 className="h-5 w-5 text-[hsl(var(--chart-2))]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">
                    {line.channel_name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {businesses.find((business) => business.id === line.business_id)?.business_name}
                  </p>
                </div>
                <Badge variant="default" className="gap-1">
                  <CheckCircle2 className="h-3 w-3" /> Active
                </Badge>
                <Button variant="outline" size="sm" onClick={() => startForm(line.id)} className="text-xs">
                  <Settings2 className="h-3 w-3 mr-1" /> Reconfigure
                </Button>
              </div>
            );
          })}
          {webhooks && (
            <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-3" data-testid="provider-webhooks">
              <p className="text-xs font-medium text-foreground">
                Paste these URLs in your {selectedProvider?.label} dashboard (shown only now — re-save to get new ones):
              </p>
              {Object.entries(webhooks).map(([k, v]) => (
                <div key={k} className="space-y-0.5">
                  <p className="text-[11px] text-muted-foreground">{k === "voice_url" ? "Voice / answer URL" : "Status / event URL"}</p>
                  <div className="flex items-center gap-2 rounded-md border border-border bg-background p-2">
                    <code className="flex-1 break-all text-xs text-muted-foreground">{v}</code>
                    <Button aria-label="Copy" size="sm" variant="ghost" onClick={() => { navigator.clipboard.writeText(v); toast.success("Copied"); }}>
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <Button variant="outline" size="sm" onClick={() => startForm(null)} disabled={!canAddLine} className="text-xs">
            <Phone className="h-3 w-3 mr-1" /> Add another number or provider
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Headphones className="h-5 w-5 text-primary" />
          Connect Telephony Provider
        </CardTitle>
        <CardDescription>
          Connect your own VoIP/SIP provider to enable inbound and outbound calling for your business.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {voipLines.length > 0 && (
          <Button variant="ghost" size="sm" className="text-xs" onClick={() => setShowForm(false)}>
            <ArrowLeft className="h-3 w-3 mr-1" /> Back to my lines
          </Button>
        )}
        {/* Step indicator */}
        <div className="flex items-center gap-1">
          {STEPS.map((s, i) => (
            <div key={s} className="flex items-center gap-1 flex-1">
              <div className={cn(
                "flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold transition-colors",
                i <= stepIndex ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              )}>
                {i < stepIndex ? <CheckCircle2 className="h-3 w-3" /> : i + 1}
              </div>
              <span className={cn(
                "text-xs hidden sm:inline",
                i <= stepIndex ? "text-foreground font-medium" : "text-muted-foreground"
              )}>{s}</span>
              {i < STEPS.length - 1 && (
                <div className={cn("flex-1 h-0.5 mx-1", i < stepIndex ? "bg-primary" : "bg-border")} />
              )}
            </div>
          ))}
        </div>

        {/* Step: Provider */}
        {step === "Provider" && (
          <div className="space-y-3">
            {!targetLineId && <>
              <p className="text-sm text-muted-foreground">Workspace connections: {channelQuota.label}</p>
              {businesses.length > 1 && (
                <div className="space-y-1.5">
                  <Label htmlFor="telephony-business">Business</Label>
                  <Select value={selectedBusinessId} onValueChange={setSelectedBusinessId}>
                    <SelectTrigger id="telephony-business"><SelectValue placeholder="Select a business" /></SelectTrigger>
                    <SelectContent>
                      {businesses.map((business) => (
                        <SelectItem key={business.id} value={business.id}>{business.business_name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {!businessesLoading && businesses.length === 0 && (
                <p className="text-sm text-muted-foreground">Create a business profile before connecting a phone line.</p>
              )}
            </>}
            <TelephonyProviderComparison selected={provider} onSelect={(id) => { setProvider(id); setCreds({}); }} />
            <Label>Select your VoIP provider</Label>
            <Select value={provider} onValueChange={(v) => { setProvider(v); setCreds({}); }}>
              <SelectTrigger><SelectValue placeholder="Choose a provider..." /></SelectTrigger>
              <SelectContent>
                {VOIP_PROVIDERS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedProvider?.docsUrl && (
              <a
                href={selectedProvider.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm text-primary hover:bg-primary/10 transition-colors"
              >
                <ExternalLink className="h-4 w-4" />
                <span className="font-medium">Open {selectedProvider.label} Dashboard →</span>
              </a>
            )}
          </div>
        )}

        {/* Step: Credentials */}
        {step === "Credentials" && (
          <div className="space-y-3 pt-2">
            <div className="rounded-lg border p-3 bg-primary/5 flex items-center gap-2">
              <Zap className="h-4 w-4 text-primary" />
              <span className="text-sm">
                <strong>Professional</strong> mode — full provider integration
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Enter your {selectedProvider?.label} credentials. These are stored securely in your workspace only.
            </p>
            {getCredFields().map((field) => (
              <div key={field.key} className="space-y-1.5">
                <Label>
                  {field.label}
                  {field.required && <span className="text-destructive ml-0.5">*</span>}
                </Label>
                <div className="relative">
                  {field.type === "select" ? (
                    <select
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                      value={creds[field.key] || field.options?.[0]?.value || ""}
                      onChange={(e) => setCreds((p) => ({ ...p, [field.key]: e.target.value }))}
                    >
                      {field.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  ) : field.type === "textarea" ? (
                    <textarea
                      className="min-h-[90px] w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
                      placeholder={field.placeholder}
                      value={creds[field.key] || ""}
                      onChange={(e) => setCreds((p) => ({ ...p, [field.key]: e.target.value }))}
                    />
                  ) : (
                  <Input
                    type={field.type === "password" && !showPassword[field.key] ? "password" : "text"}
                    placeholder={field.placeholder}
                    value={creds[field.key] || ""}
                    onChange={(e) => setCreds((p) => ({ ...p, [field.key]: e.target.value }))}
                  />
                  )}
                  {field.type === "password" && (
                    <button aria-label="Show or hide"
                      type="button"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      onClick={() => setShowPassword((p) => ({ ...p, [field.key]: !p[field.key] }))}
                    >
                      {showPassword[field.key] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  )}
                </div>
                {field.help && <p className="text-xs text-muted-foreground">{field.help}</p>}
              </div>
            ))}
          </div>
        )}

        {/* Step: Webhook */}
        {step === "Webhook" && (
          <div className="space-y-3">
            <div className="rounded-lg border border-primary/20 bg-primary/5 p-4 space-y-2">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-primary" />
                <span className="text-sm font-medium text-foreground">Webhook URL</span>
              </div>
              {provider === "twilio" || (provider === "custom_sip" && creds.bridge_provider === "twilio") ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    Configure this URL in your Twilio number's Voice settings.
                  </p>
                  <div className="flex items-center gap-2 rounded-md bg-background border border-border p-2">
                    <code className="text-xs text-muted-foreground break-all flex-1">{webhookUrl}</code>
                    <Button aria-label="Copy" size="sm" variant="ghost" onClick={copyWebhook}><Copy className="h-3.5 w-3.5" /></Button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Your personal, secret webhook URLs for {selectedProvider?.label} are created when you click "Verify &amp; Save" in the next step. Paste them in the provider dashboard
                  {provider === "custom_sip" ? ", and ask your operator to route the SIP trunk to the bridge (Telnyx) number/SIP connection." : "."}
                </p>
              )}
            </div>
            <div className="rounded-lg bg-muted/50 border border-border p-3 space-y-1">
              <p className="text-xs font-medium text-foreground flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-primary" /> Security
              </p>
              <p className="text-xs text-muted-foreground">
                Credentials are encrypted and scoped to your business workspace. Admins have view-only oversight.
              </p>
            </div>
          </div>
        )}

        {/* Step: Verify */}
        {step === "Verify" && (
          <div className="text-center py-4 space-y-3">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
              {saving ? (
                <Loader2 className="h-7 w-7 animate-spin text-primary" />
              ) : verifyResult?.ok ? (
                <CheckCircle2 className="h-7 w-7 text-[hsl(var(--chart-2))]" />
              ) : verifyResult ? (
                <AlertCircle className="h-7 w-7 text-destructive" />
              ) : (
                <Phone className="h-7 w-7 text-primary" />
              )}
            </div>
            <h3 className="text-sm font-semibold text-foreground">
              {saving ? "Verifying..." : verifyResult?.ok ? "Connection verified!" : verifyResult ? "Failed" : "Ready to verify"}
            </h3>
            {verifyResult?.detail && (
              <p className={cn("text-xs", verifyResult.ok ? "text-[hsl(var(--chart-2))]" : "text-destructive")}>
                {verifyResult.detail}
              </p>
            )}
            {!saving && !verifyResult?.ok && (
              <Button onClick={handleSave} disabled={saving} size="sm">
                <Zap className="h-3.5 w-3.5 mr-1" />
                Verify & Save
              </Button>
            )}
          </div>
        )}

        {/* Navigation */}
        <div className="flex items-center justify-between pt-2 border-t border-border">
          <Button variant="ghost" size="sm" onClick={goBack} disabled={stepIndex === 0}>
            <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Back
          </Button>
          {step !== "Verify" && (
            <Button size="sm" onClick={goNext} disabled={!canNext()}>
              Next <ArrowRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
};
