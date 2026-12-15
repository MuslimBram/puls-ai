import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, CheckCircle2, ChevronDown, Globe, KeyRound, Link2, Loader2, MessageSquarePlus, Plug, Search, Stethoscope, Trash2, Upload, XCircle } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useAuth } from "@/contexts/AuthContext";
import { useRolePermissions } from "@/hooks/useRolePermissions";
import { supabase } from "@/integrations/supabase/client";
import { useTr } from "@/lib/uiSq";

type Kind = "mcp_server" | "plugin_archive" | "marketplace" | "leah_built";
type Connector = {
  id: string; kind: Kind; name: string; description: string | null; url: string | null;
  auth_type: "none" | "oauth" | "api_key"; archive_path: string | null; status: "pending_review" | "active" | "disabled" | "rejected";
  created_at: string; created_by: string;
  credential_hint?: string | null; last_check_status?: "ok" | "failed" | null; last_check_error?: string | null; tool_count?: number | null;
};

const KIND_LABEL: Record<Kind, string> = {
  mcp_server: "Custom connector", plugin_archive: "Uploaded plugin", marketplace: "Marketplace", leah_built: "Built with LEAH",
};

const isHttpsUrl = (v: string) => { try { return new URL(v).protocol === "https:"; } catch { return false; } };

/**
 * LEAH plugins: the workspace's custom connectors (MCP servers), uploaded
 * plugin archives and marketplaces. New entries wait for review; workspace
 * owners/admins approve, disable or delete them.
 */
export default function LeahPlugins() {
  const tr = useTr();
  const navigate = useNavigate();
  const { workspace } = useWorkspace();
  const { user } = useAuth();
  const { isSuperAdmin, isAdmin } = useRolePermissions() as { isSuperAdmin?: boolean; isAdmin?: boolean };
  const canManage = !!(isSuperAdmin || isAdmin);
  const [items, setItems] = useState<Connector[]>([]);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"all" | "connectors" | "plugins">("all");
  const [dialog, setDialog] = useState<null | "connector" | "marketplace">(null);
  const [form, setForm] = useState({ name: "", description: "", url: "", auth: "none" as Connector["auth_type"], understood: false });
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [keyFor, setKeyFor] = useState<Connector | null>(null);
  const [keyValue, setKeyValue] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const leahToken = useRef<string | null>(null);

  // Credentials and connection checks go through the leah-account function,
  // which needs a LEAH session; the key itself is stored in Vault, never here.
  const callConnectors = async <T,>(body: Record<string, unknown>): Promise<T> => {
    if (!workspace?.id) throw new Error(tr("Choose a business first."));
    if (!leahToken.current) {
      const { data, error } = await supabase.functions.invoke<{ session_token?: string; error?: string }>("leah-session", { body: { workspace_id: workspace.id, mode: "direct" } });
      if (error || !data?.session_token) throw new Error(data?.error || tr("Could not open LEAH"));
      leahToken.current = data.session_token;
    }
    const { data, error } = await supabase.functions.invoke("leah-account", { body, headers: { "X-Leah-Session": leahToken.current } });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      let message = error.message;
      try { const b = await ctx?.clone().json(); if (b?.error) message = b.error; } catch { /* keep message */ }
      throw new Error(message);
    }
    return data as T;
  };

  const saveKey = async () => {
    if (!keyFor || keyValue.trim().length < 8) return;
    setBusy(keyFor.id);
    try {
      await callConnectors({ action: "connector.credential.save", connector_id: keyFor.id, secret: keyValue.trim() });
      toast.success(tr("Key saved securely."));
      setKeyFor(null); setKeyValue(""); void load();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const removeKey = async (c: Connector) => {
    setBusy(c.id);
    try { await callConnectors({ action: "connector.credential.remove", connector_id: c.id }); void load(); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const testConnector = async (c: Connector) => {
    setBusy(c.id);
    try {
      const r = await callConnectors<{ ok: boolean; error_code: string | null; tools: Array<{ name: string; access: "read" | "write" }> }>({ action: "connector.test", connector_id: c.id });
      if (r.ok) {
        const writes = r.tools.filter((t) => t.access === "write").length;
        toast.success(`${tr("Connected")}: ${r.tools.length} ${tr("tools")}, ${writes} ${tr("ask for confirmation")}.`);
      } else toast.error(`${tr("Connection failed")}: ${r.error_code}`);
      void load();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const load = useCallback(async () => {
    if (!workspace?.id) return;
    const { data, error } = await (supabase as any).from("leah_workspace_connectors").select("*")
      .eq("workspace_id", workspace.id).order("created_at", { ascending: false });
    if (error) return void toast.error(error.message);
    setItems((data ?? []) as Connector[]);
  }, [workspace?.id]);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => items.filter((c) =>
    (tab === "all" || (tab === "connectors" ? c.kind === "mcp_server" : c.kind !== "mcp_server")) &&
    (!query || `${c.name} ${c.description ?? ""} ${c.url ?? ""}`.toLowerCase().includes(query.toLowerCase()))), [items, tab, query]);

  const resetForm = () => setForm({ name: "", description: "", url: "", auth: "none", understood: false });

  const saveUrlEntry = async () => {
    if (!workspace?.id || !user) return;
    const kind: Kind = dialog === "marketplace" ? "marketplace" : "mcp_server";
    if (!form.name.trim() || !isHttpsUrl(form.url.trim())) return void toast.error(tr("Enter a name and an https:// address."));
    setSaving(true);
    const { error } = await (supabase as any).from("leah_workspace_connectors").insert({
      workspace_id: workspace.id, created_by: user.id, kind, name: form.name.trim().slice(0, 80),
      description: form.description.trim().slice(0, 300) || null, url: form.url.trim(),
      auth_type: kind === "mcp_server" ? form.auth : "none",
    });
    setSaving(false);
    if (error) return void toast.error(error.message);
    toast.success(tr("Added. It waits for review before LEAH can use it."));
    setDialog(null); resetForm(); void load();
  };

  const uploadArchive = async (file: File) => {
    if (!workspace?.id || !user) return;
    if (!/\.zip$/i.test(file.name)) return void toast.error(tr("Upload a .zip plugin archive."));
    if (file.size > 10 * 1024 * 1024) return void toast.error(tr("The file is over the 10 MB limit."));
    const path = `${workspace.id}/plugins/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const { error: upErr } = await supabase.storage.from("leah-attachments").upload(path, file, { contentType: "application/zip", upsert: false });
    if (upErr) return void toast.error(upErr.message);
    const { error } = await (supabase as any).from("leah_workspace_connectors").insert({
      workspace_id: workspace.id, created_by: user.id, kind: "plugin_archive", name: file.name.replace(/\.zip$/i, "").slice(0, 80), archive_path: path,
    });
    if (error) return void toast.error(error.message);
    toast.success(tr("Added. It waits for review before LEAH can use it."));
    void load();
  };

  const setStatus = async (id: string, status: Connector["status"]) => {
    const { error } = await (supabase as any).from("leah_workspace_connectors").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) return void toast.error(error.message);
    void load();
  };

  const remove = async (c: Connector) => {
    if (!window.confirm(tr("Delete this plugin? This cannot be undone."))) return;
    if (c.archive_path) await supabase.storage.from("leah-attachments").remove([c.archive_path]);
    const { error } = await (supabase as any).from("leah_workspace_connectors").delete().eq("id", c.id);
    if (error) return void toast.error(error.message);
    void load();
  };

  const statusBadge = (s: Connector["status"]) =>
    s === "active" ? <Badge className="bg-emerald-600/20 text-emerald-400">{tr("Active")}</Badge>
      : s === "pending_review" ? <Badge variant="secondary">{tr("Waiting for review")}</Badge>
      : s === "rejected" ? <Badge variant="destructive">{tr("Rejected")}</Badge>
      : <Badge variant="outline">{tr("Disabled")}</Badge>;

  return (
    <DashboardLayout>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Plug className="h-6 w-6 text-primary" />{tr("Plugins")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{tr("Connect plugins so LEAH can work across your tools.")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Search")} className="pl-9" />
          </div>
          <div className="flex rounded-md border p-0.5">
            {(["all", "connectors", "plugins"] as const).map((k) => (
              <Button key={k} size="sm" variant={tab === k ? "secondary" : "ghost"} className="h-8" onClick={() => setTab(k)}>
                {tr(k === "all" ? "All" : k === "connectors" ? "Connectors" : "Plugins")}
              </Button>
            ))}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="sm" className="h-9">{tr("Add")} <ChevronDown className="ml-1 h-4 w-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem onClick={() => fileRef.current?.click()}><Upload className="mr-2 h-4 w-4" />{tr("Upload plugin")}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => { resetForm(); setDialog("connector"); }}><Link2 className="mr-2 h-4 w-4" />{tr("Add custom connector")}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => navigate(`/leah?prompt=${encodeURIComponent(tr("Help me create a plugin for my business. Ask me what it should do."))}`)}>
                <MessageSquarePlus className="mr-2 h-4 w-4" />{tr("Create with LEAH")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => { resetForm(); setDialog("marketplace"); }}><Globe className="mr-2 h-4 w-4" />{tr("Add marketplace")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <input ref={fileRef} type="file" accept=".zip,application/zip" className="sr-only"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadArchive(f); e.target.value = ""; }} />
        </div>

        <Card>
          <CardContent className="space-y-1 pt-4">
            <p className="pb-2 text-sm font-semibold">{tr("Your plugins")}</p>
            {shown.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{tr("No plugins yet. Use Add to connect one.")}</p>}
            {shown.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3 border-b py-3 last:border-0">
                <div className="flex min-w-0 basis-full items-start gap-3">
                <Plug className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium">{c.name}</p>
                  <p className="break-all text-xs text-muted-foreground">{tr(KIND_LABEL[c.kind])}{c.url ? ` · ${c.url}` : ""}{c.description ? ` · ${c.description}` : ""}</p>
                  {c.kind === "mcp_server" && (
                    <p className="break-words text-xs text-muted-foreground">
                      {c.auth_type !== "none" && (c.credential_hint ? `${tr("Key")}: ${c.credential_hint}` : tr("No key saved yet"))}
                      {c.last_check_status === "ok" && ` · ${tr("Connected")}: ${c.tool_count ?? 0} ${tr("tools")}`}
                      {c.last_check_status === "failed" && ` · ${tr("Connection failed")}: ${c.last_check_error ?? ""}`}
                    </p>
                  )}
                </div>
                </div>
                <div className="flex basis-full flex-wrap items-center gap-2 pl-8">
                {busy === c.id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                {canManage && c.kind === "mcp_server" && c.auth_type !== "none" && (
                  <Button size="sm" variant="outline" className="h-8" disabled={busy !== null} onClick={() => { setKeyValue(""); setKeyFor(c); }}><KeyRound className="mr-1 h-3.5 w-3.5" />{tr(c.credential_hint ? "Change key" : "Add key")}</Button>
                )}
                {canManage && c.kind === "mcp_server" && (
                  <Button size="sm" variant="outline" className="h-8" disabled={busy !== null} onClick={() => void testConnector(c)}><Stethoscope className="mr-1 h-3.5 w-3.5" />{tr("Test")}</Button>
                )}
                {statusBadge(c.status)}
                {canManage && c.status !== "active" && (
                  <Button size="sm" variant="outline" className="h-8" onClick={() => void setStatus(c.id, "active")}><CheckCircle2 className="mr-1 h-3.5 w-3.5" />{tr("Approve")}</Button>
                )}
                {canManage && c.status === "active" && (
                  <Button size="sm" variant="outline" className="h-8" onClick={() => void setStatus(c.id, "disabled")}><XCircle className="mr-1 h-3.5 w-3.5" />{tr("Disable")}</Button>
                )}
                {(canManage || c.created_by === user?.id) && (
                  <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={tr("Delete")} onClick={() => void remove(c)}><Trash2 className="h-4 w-4" /></Button>
                )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
        <p className="text-xs text-muted-foreground">{tr("LEAH uses active connectors in chat with Anthropic and OpenAI models. Actions that may change or delete data run only after you confirm them.")}</p>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open) setDialog(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr(dialog === "marketplace" ? "Add marketplace" : "Add custom connector")}</DialogTitle>
            <DialogDescription>{tr(dialog === "marketplace"
              ? "Add a marketplace address to browse more plugins."
              : "Connect LEAH to a tool that isn't in the list, like your own software or a server you're building.")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div><Label>{tr("Name")}</Label><Input value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={tr("Custom Tool")} /></div>
            {dialog === "connector" && (
              <div><Label>{tr("Description (optional)")}</Label><Input value={form.description} maxLength={300} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={tr("Explain what it does in a few words")} /></div>
            )}
            <div><Label>{tr(dialog === "marketplace" ? "Marketplace URL" : "Server URL")}</Label><Input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://example.com/mcp" /></div>
            {dialog === "connector" && (
              <div><Label>{tr("Authentication")}</Label>
                <Select value={form.auth} onValueChange={(auth) => setForm({ ...form, auth: auth as Connector["auth_type"] })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{tr("None")}</SelectItem>
                    <SelectItem value="oauth">OAuth</SelectItem>
                    <SelectItem value="api_key">{tr("API key")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="flex items-start gap-2 rounded-md border border-amber-600/40 bg-amber-500/10 p-3 text-xs">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <span>{tr("Only connect servers you trust. An untrusted server may read information shared with it or make LEAH change or delete data.")}</span>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={form.understood} onCheckedChange={(v) => setForm({ ...form, understood: v === true })} />
              {tr("I understand and want to continue")}
            </label>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialog(null)}>{tr("Cancel")}</Button>
            <Button disabled={saving || !form.understood || !form.name.trim() || !isHttpsUrl(form.url.trim())} onClick={() => void saveUrlEntry()}>{tr("Add")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={keyFor !== null} onOpenChange={(open) => { if (!open) { setKeyFor(null); setKeyValue(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr(keyFor?.auth_type === "oauth" ? "OAuth access token" : "API key")} · {keyFor?.name}</DialogTitle>
            <DialogDescription>{tr("It is stored encrypted in Vault and sent only to this connector's server as a Bearer token. It is never shown again.")}</DialogDescription>
          </DialogHeader>
          <Input type="password" autoComplete="off" value={keyValue} onChange={(e) => setKeyValue(e.target.value)} placeholder="••••••••" />
          <DialogFooter>
            {keyFor?.credential_hint && <Button variant="ghost" className="mr-auto text-destructive" disabled={busy !== null} onClick={() => { const c = keyFor; setKeyFor(null); if (c) void removeKey(c); }}>{tr("Remove key")}</Button>}
            <Button variant="ghost" onClick={() => setKeyFor(null)}>{tr("Cancel")}</Button>
            <Button disabled={busy !== null || keyValue.trim().length < 8} onClick={() => void saveKey()}>{tr("Save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
}
