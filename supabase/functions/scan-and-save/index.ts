import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { getServiceKey } from "../_shared/admin-client.ts";
import { firecrawlScrape } from "../_shared/firecrawl.ts";

const ALLOW_ANY_ORIGIN = false;
const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: ALLOW_ANY_ORIGIN });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCors(req) });

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const jwt = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await supabaseClient.auth.getClaims(jwt);
    if (claimsError || !claimsData?.claims?.sub) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    const userId = claimsData.claims.sub as string;
    const { url, scan_name, scan_type } = await req.json();

    if (!url || !scan_name) {
      return new Response(JSON.stringify({ error: "URL dhe emri janë të detyrueshëm" }), {
        status: 400,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    const apiKey = Deno.env.get("FIRECRAWL_API_KEY");
    if (!apiKey) {
      return new Response(JSON.stringify({ error: "FIRECRAWL_API_KEY nuk është konfiguruar" }), {
        status: 500,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    // Format URL
    let formattedUrl = url.trim();
    if (!formattedUrl.startsWith("http://") && !formattedUrl.startsWith("https://")) {
      formattedUrl = `https://${formattedUrl}`;
    }

    console.log(`Scanning: ${formattedUrl} as "${scan_name}" (${scan_type})`);

    // Scrape with Firecrawl
    const scrape = await firecrawlScrape(apiKey, formattedUrl, {
      formats: ["markdown", "links"],
      onlyMainContent: true,
    });

    if (!scrape.ok) {
      console.error("Firecrawl error:", scrape.body);
      return new Response(
        JSON.stringify({ error: scrape.body.error || `Skanimi dështoi (${scrape.status})` }),
        { status: scrape.status, headers: { ...getCors(req), "Content-Type": "application/json" } }
      );
    }

    const markdown = scrape.data?.markdown || "";
    const links = scrape.data?.links || [];
    const metadata = scrape.data?.metadata || {};

    // Save to admin_saved_scans using service role
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      getServiceKey()!
    );

    const { data: savedScan, error: saveError } = await supabaseAdmin
      .from("admin_saved_scans")
      .insert({
        user_id: userId,
        scan_name,
        url: formattedUrl,
        scan_type: scan_type || "general",
        content_markdown: markdown,
        metadata: {
          title: metadata.title || null,
          description: metadata.description || null,
          language: metadata.language || null,
          statusCode: metadata.statusCode || null,
          sourceURL: metadata.sourceURL || formattedUrl,
          links_count: links.length,
        },
        extracted_items: links.slice(0, 50).map((l: string) => ({ url: l })),
        status: "completed",
      })
      .select("id")
      .single();

    if (saveError) {
      console.error("Save error:", saveError);
      return new Response(JSON.stringify({ error: "Ruajtja dështoi: " + saveError.message }), {
        status: 500,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    console.log(`Scan saved: ${savedScan.id}`);

    return new Response(
      JSON.stringify({
        success: true,
        scan_id: savedScan.id,
        title: metadata.title,
        content_length: markdown.length,
        links_found: links.length,
      }),
      { headers: { ...getCors(req), "Content-Type": "application/json" } }
    );
  } catch (e: any) {
    console.error("Scan error:", e);
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500,
      headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  }
});
