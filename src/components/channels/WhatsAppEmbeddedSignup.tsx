import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

type Config = { enabled: boolean; app_id?: string; config_id?: string; graph_version?: string };
type FB = {
  init: (o: Record<string, unknown>) => void;
  login: (cb: (r: { authResponse?: { code?: string } }) => void, o: Record<string, unknown>) => void;
};
declare global { interface Window { FB?: FB; fbAsyncInit?: () => void } }

const SDK_ID = "facebook-jssdk";

function loadSdk(appId: string, version: string): Promise<FB> {
  return new Promise((resolve, reject) => {
    if (window.FB) { window.FB.init({ appId, version, xfbml: false, cookie: true }); return resolve(window.FB); }
    window.fbAsyncInit = () => {
      window.FB!.init({ appId, version, xfbml: false, cookie: true });
      resolve(window.FB!);
    };
    if (!document.getElementById(SDK_ID)) {
      const s = document.createElement("script");
      s.id = SDK_ID; s.async = true; s.defer = true; s.crossOrigin = "anonymous";
      s.src = "https://connect.facebook.net/en_US/sdk.js";
      s.onerror = () => reject(new Error("sdk_load_failed"));
      document.body.appendChild(s);
    }
  });
}

/**
 * "Lidhu me një klik": Meta's WhatsApp Embedded Signup. Shown only when the
 * platform has the Embedded Signup configuration; otherwise renders nothing
 * and the manual fields stay the only way.
 */
export function WhatsAppEmbeddedSignup({
  workspaceId, businessId, channelName, isNewChannel, onConnected,
}: {
  workspaceId?: string; businessId?: string | null; channelName?: string; isNewChannel: boolean;
  onConnected: (info: { display_phone_number?: string | null }) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const session = useRef<{ phone_number_id?: string; waba_id?: string }>({});

  const { data: cfg } = useQuery({
    queryKey: ["wa-embedded-config"],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<Config> => {
      const { data, error } = await supabase.functions.invoke("validate-whatsapp-connection", { body: { action: "embedded_config" } });
      if (error) return { enabled: false };
      return (data ?? { enabled: false }) as Config;
    },
  });

  // Meta posts the chosen WABA and phone number to the page when the popup finishes.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      let host = "";
      try { host = new URL(event.origin).hostname; } catch { return; }
      if (host !== "facebook.com" && !host.endsWith(".facebook.com")) return;
      try {
        const msg = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (msg?.type !== "WA_EMBEDDED_SIGNUP") return;
        if (msg.event === "FINISH" || msg.event === "FINISH_ONLY_WABA") {
          session.current = { phone_number_id: msg.data?.phone_number_id, waba_id: msg.data?.waba_id };
        }
      } catch { /* not a signup message */ }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  if (!cfg?.enabled || !cfg.app_id || !cfg.config_id) return null;

  const fail = (key: string) => {
    toast.error(t(`waEmbedded.errors.${key}`, { defaultValue: t("waEmbedded.errors.generic") }));
    setBusy(false);
  };

  const start = async () => {
    if (!workspaceId || !businessId) return fail("no_business");
    setBusy(true);
    try {
      if (isNewChannel) {
        const { data: limit } = await supabase.functions.invoke("enforce-limits", { body: { action: "add", resource: "channels" } });
        if (limit && limit.allowed === false) { toast.error(limit.error || t("waEmbedded.errors.limit")); setBusy(false); return; }
      }
      const fb = await loadSdk(cfg.app_id!, cfg.graph_version || "v23.0");
      session.current = {};
      fb.login((resp) => {
        const code = resp.authResponse?.code;
        if (!code) return fail("cancelled");
        // The FINISH message can land a moment after the login callback.
        let tries = 0;
        const finish = async () => {
          const { phone_number_id, waba_id } = session.current;
          if ((!phone_number_id || !waba_id) && tries++ < 20) { setTimeout(finish, 250); return; }
          if (!phone_number_id || !waba_id) return fail("no_number");
          const { data, error } = await supabase.functions.invoke("validate-whatsapp-connection", {
            body: { action: "embedded_complete", workspace_id: workspaceId, business_id: businessId, code, phone_number_id, waba_id, channel_name: channelName },
          });
          if (error || !data?.ok) return fail(data?.error || "generic");
          await Promise.all([
            qc.invalidateQueries({ queryKey: ["channels"] }),
            qc.invalidateQueries({ queryKey: ["connected-channels"] }),
          ]);
          toast.success(t("waEmbedded.connected", { number: data.display_phone_number || "" }));
          setBusy(false);
          onConnected({ display_phone_number: data.display_phone_number });
        };
        void finish();
      }, {
        config_id: cfg.config_id,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {}, featureType: "", sessionInfoVersion: "3" },
      });
    } catch {
      fail("sdk");
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-primary/40 p-3">
      <p className="text-sm font-medium">{t("waEmbedded.title")}</p>
      <p className="text-sm text-muted-foreground">{t("waEmbedded.desc")}</p>
      <Button type="button" className="w-full" disabled={busy} onClick={start}>
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MessageCircle className="mr-2 h-4 w-4" />}
        {busy ? t("waEmbedded.connecting") : t("waEmbedded.button")}
      </Button>
      <p className="text-center text-xs text-muted-foreground">{t("waEmbedded.or")}</p>
    </div>
  );
}
