import { useMemo } from "react";
import { Download } from "lucide-react";
import { pageDocument, pageTitle } from "../../../../supabase/functions/_shared/studio-page";
import { useTr } from "@/lib/uiSq";

/**
 * A page written by LEAH. It is shown in a locked frame (no scripts, no network, no top navigation)
 * and can be downloaded as one HTML file. Changes are asked for in the chat, so the work stays beside it.
 */
export function HtmlStudioPanel({ html, onClear }: { html: string; onClear?: () => void }) {
  const tr = useTr();
  const doc = useMemo(() => pageDocument(html), [html]);
  const title = pageTitle(html) || "faqe";
  const download = () => {
    const url = URL.createObjectURL(new Blob([doc], { type: "text/html;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "faqe"}.html`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{tr("Page preview. Ask LEAH for changes in the chat and the page refreshes here.")}</p>
        <div className="flex gap-2">
          <button type="button" onClick={download} className="inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted"><Download className="h-4 w-4" />{tr("Download HTML")}</button>
          {onClear && <button type="button" onClick={onClear} className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">{tr("Switch to field editing")}</button>}
        </div>
      </div>
      <iframe title={tr("Page preview")} sandbox="" srcDoc={doc} className="h-[70vh] w-full rounded-lg border bg-white" />
    </section>
  );
}
