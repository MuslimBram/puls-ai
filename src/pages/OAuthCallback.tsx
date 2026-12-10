import { useEffect, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Loader2, CheckCircle, XCircle, Instagram } from "lucide-react";
import { Button } from "@/components/ui/button";

type ConnectedProfile = {
  username?: string;
  display_name?: string;
  profile_picture_url?: string;
  channel_type?: "instagram" | "facebook";
  page_count?: number;
  selection_strategy?: string;
  instagram_username?: string | null;
};

/** A Facebook Page Meta returned; the server keeps its token, this is only for choosing. */
type PageChoice = {
  id: string;
  name: string | null;
  category: string | null;
  facebook_user_name?: string | null;
  instagram_username: string | null;
  profile_picture_url: string | null;
};

/** The server's own message for a failed call, instead of "non-2xx status code". */
async function functionErrorMessage(fnError: unknown, data: any): Promise<string> {
  if (data?.error) return String(data.error);
  const ctx = (fnError as { context?: Response })?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const body = await ctx.clone().json();
      if (body?.error) return String(body.error);
    } catch { /* not JSON */ }
  }
  return (fnError as Error)?.message || "Failed to connect";
}

const EXPIRED_HINT = "Koha e hyrjes skadoi. Kthehuni te Channels dhe shtypni përsëri “Hyr përsëri me Facebook”.";

const OAuthCallback = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<"loading" | "choose" | "success" | "error">("loading");
  const [message, setMessage] = useState("");
  const [profile, setProfile] = useState<ConnectedProfile | null>(null);
  const [pages, setPages] = useState<PageChoice[]>([]);
  const [picking, setPicking] = useState<string | null>(null);

  const showConnected = (data: Record<string, any>) => {
    const connected: ConnectedProfile = {
      username: data.username,
      display_name: data.display_name,
      profile_picture_url: data.profile_picture_url,
      channel_type: data.channel_type,
      page_count: data.page_count,
      selection_strategy: data.selection_strategy,
      instagram_username: data.instagram_username,
    };
    setProfile(connected);
    setStatus("success");
    const providerName = connected.channel_type === "facebook" ? "Facebook" : "Instagram";
    const name = connected.display_name || connected.username || providerName;
    const igNote = connected.channel_type === "facebook"
      ? (connected.instagram_username ? ` Instagram @${connected.instagram_username} u lidh bashkë me të.` : " Kjo faqe nuk ka Instagram biznesi të lidhur.")
      : "";
    setMessage(`${name} u lidh me sukses.${igNote}`);
  };

  // Second step: the user picked one of the Pages Meta returned.
  const choosePage = async (pageId: string) => {
    setPicking(pageId);
    try {
      const { data, error: fnError } = await supabase.functions.invoke("instagram-oauth-callback", {
        body: {
          state: searchParams.get("state"),
          page_id: pageId,
          redirect_uri: `${window.location.origin}/oauth/callback`,
        },
      });
      if (fnError || data?.error) throw new Error(await functionErrorMessage(fnError, data));
      showConnected(data);
    } catch (err) {
      setStatus("error");
      setMessage(err instanceof Error ? (/expired|Invalid OAuth state/i.test(err.message) ? EXPIRED_HINT : err.message) : "Connection failed");
    } finally {
      setPicking(null);
    }
  };

  useEffect(() => {
    const code = searchParams.get("code");
    const state = searchParams.get("state");
    const error = searchParams.get("error");

    if (error) {
      setStatus("error");
      setMessage(searchParams.get("error_description") || "Authorization was denied.");
      return;
    }

    if (!code || !state) {
      setStatus("error");
      setMessage("Missing authorization code or state parameter.");
      return;
    }

    const exchangeCode = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
          setStatus("error");
          setMessage("You must be logged in. Please log in and try again.");
          return;
        }

        // This legacy function name now handles both Instagram and Facebook
        // by resolving the provider from the server-stored OAuth state.
        const { data, error: fnError } = await supabase.functions.invoke("instagram-oauth-callback", {
          body: {
            code,
            state,
            redirect_uri: `${window.location.origin}/oauth/callback`,
          },
        });

        if (fnError || data?.error) {
          throw new Error(await functionErrorMessage(fnError, data));
        }

        // Owners: every Page went to the shared list; split them by business there.
        if (data.pooled) {
          navigate(`/faqet-facebook?ngarkuar=${encodeURIComponent(String(data.page_count ?? 0))}`, { replace: true });
          return;
        }

        if (data.needs_page_selection) {
          setPages(data.pages ?? []);
          setStatus("choose");
          return;
        }
        showConnected(data);
      } catch (err) {
        setStatus("error");
        setMessage(err instanceof Error ? (/expired|Invalid OAuth state/i.test(err.message) ? EXPIRED_HINT : err.message) : "Connection failed");
      }
    };

    exchangeCode();
  }, [searchParams]);

  const providerName = profile?.channel_type === "facebook" ? "Facebook" : "Instagram";

  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="text-center space-y-6 p-8 max-w-md">
        {status === "loading" && (
          <>
            <Loader2 className="h-12 w-12 animate-spin text-primary mx-auto" />
            <h2 className="text-xl font-semibold">Connecting your account...</h2>
            <p className="text-muted-foreground">Please wait while we complete the authorization.</p>
          </>
        )}

        {status === "choose" && (
          <>
            <h2 className="text-xl font-semibold">Zgjidhni faqen Facebook</h2>
            <p className="text-muted-foreground">
              Meta ktheu {pages.length} faqe{pages[0]?.facebook_user_name ? <> nga llogaria <strong>{pages[0].facebook_user_name}</strong></> : null}. Zgjidhni atë që i përket këtij biznesi; Instagram-i i saj lidhet bashkë me të. Faqet e lidhura më parë nuk fshihen.
            </p>
            <ul className="space-y-2 text-left">
              {pages.map((page) => (
                <li key={page.id}>
                  <button
                    type="button"
                    disabled={picking !== null}
                    onClick={() => choosePage(page.id)}
                    className="flex w-full items-center gap-3 rounded-xl border p-3 transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-60"
                  >
                    {page.profile_picture_url
                      ? <img src={page.profile_picture_url} alt="" className="h-10 w-10 shrink-0 rounded-full" />
                      : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted font-semibold">{(page.name || "?").slice(0, 1)}</span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{page.name || page.id}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {page.category || "Faqe"}
                        {page.instagram_username
                          ? <> · <Instagram className="inline h-3 w-3" /> @{page.instagram_username}</>
                          : " · pa Instagram biznesi"}
                      </span>
                    </span>
                    {picking === page.id && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
                  </button>
                </li>
              ))}
            </ul>
            <Button variant="outline" onClick={() => navigate("/channels")} className="w-full">Anulo</Button>
          </>
        )}

        {status === "success" && (
          <>
            <div className="mx-auto w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center">
              <CheckCircle className="h-8 w-8 text-primary" />
            </div>
            {profile?.profile_picture_url && (
              <img
                src={profile.profile_picture_url}
                alt={profile.display_name || profile.username || providerName}
                className="w-16 h-16 rounded-full mx-auto border-2 border-primary"
              />
            )}
            <h2 className="text-xl font-semibold">{providerName} Connected!</h2>
            <p className="text-muted-foreground">{message}</p>
            <Button onClick={() => navigate("/channels")} className="w-full">
              Go to Channels
            </Button>
          </>
        )}

        {status === "error" && (
          <>
            <div className="mx-auto w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center">
              <XCircle className="h-8 w-8 text-destructive" />
            </div>
            <h2 className="text-xl font-semibold">Connection Failed</h2>
            <p className="text-muted-foreground">{message}</p>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => navigate("/channels")} className="flex-1">
                Back to Channels
              </Button>
              <Button onClick={() => window.location.reload()} className="flex-1">
                Try Again
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default OAuthCallback;
