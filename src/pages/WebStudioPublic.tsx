import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { readWebSpec } from "@/components/leah/studio/webStudioSpec";
import { WebStudioView } from "@/components/leah/studio/WebStudioView";

type Publication = { kind: string; spec: unknown; version: number };
export default function WebStudioPublic() {
  const { slug } = useParams();
  const [state, setState] = useState<{ slug?: string; loading: boolean; data?: Publication; error?: boolean }>({ loading: true });
  useEffect(() => {
    let active = true;
    if (!slug || !/^[a-f0-9]{32}$/.test(slug)) { setState({ slug, loading: false }); return; }
    setState({ slug, loading: true });
    void (async () => {
      try {
        const { data, error } = await supabase.rpc("leah_studio_public_read" as never, { p_slug: slug } as never);
        if (active) setState({ slug, loading: false, data: data as Publication | undefined, error: Boolean(error) });
      } catch { if (active) setState({ slug, loading: false, error: true }); }
    })();
    return () => { active = false; };
  }, [slug]);
  if (state.loading || state.slug !== slug) return <main className="p-6" aria-busy="true">Duke ngarkuar…</main>;
  if (state.error) return <main className="p-6">Faqja nuk u ngarkua. Provo përsëri.</main>;
  if (!state.data) return <main className="p-6">Kjo faqe nuk është e publikuar.</main>;
  return <main className="min-h-screen bg-background text-foreground">
    <div className="border-b px-5 py-2 text-xs text-muted-foreground">Projekt i publikuar nga një përdorues i LEAH Studio</div>
    <WebStudioView spec={readWebSpec(state.data.spec)} interactive={state.data.kind === "webapp"} storageKey={`leah-site:${slug}:${state.data.version}`} />
  </main>;
}
