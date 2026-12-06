import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { usePartnerAccount } from "@/hooks/usePartner";
import { useResellerClients, useResellerAnalytics, useProvisionClient, useUpdateClientPlan } from "@/hooks/useReseller";
import { PartnerBulkBilling } from "@/components/PartnerBulkBilling";
import { Building2, Plus, Users, DollarSign, AlertTriangle, Loader2, ShieldCheck, Palette, ArrowRight } from "lucide-react";

type WlClient = {
  workspace_id: string; name: string; business_name: string | null; industry: string | null; created_at: string;
  my_role: string; member_count: number; lead_count: number; thread_count: number;
  assigned_plan: string | null; is_active: boolean | null; monthly_override_price: number | null; has_branding: boolean;
};
type WlOverview = {
  license: null | { status: string; brand: string; legal_name: string; domains: string[] | null; expires: string | null;
    max_workspaces: number; max_users: number; white_label_ui: boolean; reseller_permitted: boolean };
  partner: null | { id: string; name: string; status: string; commission_rate: number };
  usage: { clients: number; members: number };
  clients: WlClient[];
};

const ResellerDashboard = () => {
  const navigate = useNavigate();
  const { switchWorkspace } = useWorkspace();
  const { data: overview, isLoading: overviewLoading } = useQuery({
    queryKey: ["white-label-overview"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("white_label_overview" as any);
      if (error) throw error;
      return (data ?? null) as unknown as WlOverview | null;
    },
  });
  const openClient = (id: string) => { switchWorkspace(id); navigate(`/dashboard?business=${id}`); };
  const { data: partner, isLoading: partnerLoading } = usePartnerAccount();
  const { data: clients } = useResellerClients(partner?.id ?? null);
  const { data: analytics } = useResellerAnalytics(partner?.id ?? null);
  const provisionClient = useProvisionClient();
  const updatePlan = useUpdateClientPlan();

  const [newName, setNewName] = useState("");
  const [newPlan, setNewPlan] = useState("starter");
  const [dialogOpen, setDialogOpen] = useState(false);

  if (partnerLoading || overviewLoading) return <DashboardLayout><div className="flex items-center justify-center h-64"><Loader2 className="h-6 w-6 animate-spin" /></div></DashboardLayout>;
  if (!partner && !overview) return <DashboardLayout><Card><CardContent className="py-12 text-center text-muted-foreground">You need an active White-Label licence or partner account to access this page.</CardContent></Card></DashboardLayout>;

  const handleProvision = async () => {
    if (!newName.trim()) return;
    if (!partner) return;
    await provisionClient.mutateAsync({ partnerId: partner.id, businessName: newName, plan: newPlan });
    setNewName("");
    setDialogOpen(false);
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Reseller Dashboard</h1>
            <p className="text-sm text-muted-foreground">Manage client workspaces and billing under your brand</p>
          </div>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button disabled={!partner}><Plus className="mr-2 h-4 w-4" />Provision Client</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader><DialogTitle>New Client Workspace</DialogTitle></DialogHeader>
              <div className="space-y-4 pt-2">
                <Input placeholder="Business name" value={newName} onChange={(e) => setNewName(e.target.value)} />
                <Select value={newPlan} onValueChange={setNewPlan}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="free">Free</SelectItem>
                    <SelectItem value="starter">Starter</SelectItem>
                    <SelectItem value="growth">Growth</SelectItem>
                    <SelectItem value="pro">Pro</SelectItem>
                    <SelectItem value="enterprise">Enterprise</SelectItem>
                  </SelectContent>
                </Select>
                <Button onClick={handleProvision} disabled={provisionClient.isPending} className="w-full">
                  {provisionClient.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Create Workspace
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>

        {/* Licence, limits and branding */}
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" />White-Label licence</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {!overview?.license ? (
              <p className="text-sm text-muted-foreground">No White-Label licence is attached to this account yet. Packages: 50 clients, 300 clients or Unlimited. Hosting, API, AI, WhatsApp and SMS are billed separately.</p>
            ) : (() => {
              const l = overview.license!;
              const unlimited = l.max_workspaces < 0;
              const used = overview.usage.clients;
              const pct = unlimited ? 0 : Math.min(100, Math.round((used / Math.max(1, l.max_workspaces)) * 100));
              const full = !unlimited && used >= l.max_workspaces;
              return (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={l.status === "active" ? "default" : "destructive"}>{l.status}</Badge>
                    <span className="text-sm font-medium">{l.brand}</span>
                    <span className="text-xs text-muted-foreground">{l.legal_name}</span>
                    {l.expires && <span className="text-xs text-muted-foreground">· expires {new Date(l.expires).toLocaleDateString()}</span>}
                  </div>
                  <div>
                    <div className="flex justify-between text-xs text-muted-foreground mb-1">
                      <span>Client businesses</span>
                      <span>{used} / {unlimited ? "Unlimited" : l.max_workspaces}</span>
                    </div>
                    {!unlimited && <div className="h-2 rounded-full bg-muted overflow-hidden"><div className={`h-full ${full ? "bg-destructive" : "bg-primary"}`} style={{ width: `${pct}%` }} /></div>}
                    {full && <p className="text-xs text-destructive mt-1">Client limit reached: upgrade the licence to add more.</p>}
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                    <span>Users limit: {l.max_users < 0 ? "Unlimited" : l.max_users}</span>
                    <span>Own brand UI: {l.white_label_ui ? "yes" : "no"}</span>
                    <span>Reselling: {l.reseller_permitted ? "allowed" : "not allowed"}</span>
                    <span>Domains: {l.domains && l.domains.length ? l.domains.join(", ") : "none yet"}</span>
                  </div>
                </>
              );
            })()}
            <Button variant="outline" size="sm" onClick={() => navigate("/branding")}><Palette className="mr-2 h-4 w-4" />Brand settings</Button>
          </CardContent>
        </Card>

        {/* Analytics Cards */}
        <div className="grid gap-4 md:grid-cols-4">
          <Card><CardContent className="pt-6"><div className="flex items-center gap-3"><Users className="h-8 w-8 text-primary" /><div><p className="text-2xl font-bold">{analytics?.totalClients ?? 0}</p><p className="text-xs text-muted-foreground">Total Clients</p></div></div></CardContent></Card>
          <Card><CardContent className="pt-6"><div className="flex items-center gap-3"><Building2 className="h-8 w-8 text-green-500" /><div><p className="text-2xl font-bold">{analytics?.activeClients ?? 0}</p><p className="text-xs text-muted-foreground">Active</p></div></div></CardContent></Card>
          <Card><CardContent className="pt-6"><div className="flex items-center gap-3"><DollarSign className="h-8 w-8 text-accent" /><div><p className="text-2xl font-bold">${analytics?.totalRevenue?.toFixed(0) ?? 0}</p><p className="text-xs text-muted-foreground">Monthly Revenue</p></div></div></CardContent></Card>
          <Card><CardContent className="pt-6"><div className="flex items-center gap-3"><AlertTriangle className="h-8 w-8 text-destructive" /><div><p className="text-2xl font-bold">{analytics?.churnedClients ?? 0}</p><p className="text-xs text-muted-foreground">Churned</p></div></div></CardContent></Card>
        </div>

        <Tabs defaultValue="clients">
          <TabsList>
            <TabsTrigger value="clients">Client Workspaces</TabsTrigger>
            <TabsTrigger value="billing">Bulk Billing</TabsTrigger>
            <TabsTrigger value="analytics">Analytics</TabsTrigger>
          </TabsList>

          <TabsContent value="clients" className="space-y-3">
            {(overview?.clients || []).length === 0 ? (
              <Card><CardContent className="py-8 text-center text-muted-foreground">No client businesses yet. Provision your first client above.</CardContent></Card>
            ) : (
              (overview?.clients || []).map((c) => (
                <Card key={c.workspace_id}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <Building2 className="h-5 w-5 text-muted-foreground shrink-0" />
                      <div className="min-w-0">
                        <p className="font-medium truncate">{c.business_name || c.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {c.industry || "Industry not configured"} · {c.lead_count} leads · {c.thread_count} conversations · {c.member_count} members
                        </p>
                        <p className="text-xs text-muted-foreground">Created {new Date(c.created_at).toLocaleDateString()}{c.has_branding ? " · own brand set" : ""}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {c.assigned_plan && (
                        <>
                          <Badge variant={c.is_active ? "default" : "secondary"}>{c.is_active ? "Active" : "Inactive"}</Badge>
                          <Select value={c.assigned_plan} onValueChange={(plan) => {
                            const rc = (clients || []).find((x) => x.workspace_id === c.workspace_id);
                            if (rc) updatePlan.mutate({ clientId: rc.id, plan });
                          }}>
                            <SelectTrigger className="w-28 h-8 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="free">Free</SelectItem>
                              <SelectItem value="starter">Starter</SelectItem>
                              <SelectItem value="growth">Growth</SelectItem>
                              <SelectItem value="pro">Pro</SelectItem>
                              <SelectItem value="enterprise">Enterprise</SelectItem>
                            </SelectContent>
                          </Select>
                        </>
                      )}
                      <Button size="sm" variant="outline" onClick={() => openClient(c.workspace_id)}>Open<ArrowRight className="ml-1 h-3 w-3" /></Button>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </TabsContent>

          <TabsContent value="billing">
            {partner ? <PartnerBulkBilling partnerId={partner.id} /> : <Card><CardContent className="py-8 text-center text-muted-foreground">Bulk billing needs a partner account.</CardContent></Card>}
          </TabsContent>

          <TabsContent value="analytics" className="space-y-4">
            <Card>
              <CardHeader><CardTitle className="text-base">Plan Distribution</CardTitle></CardHeader>
              <CardContent>
                {analytics?.planDistribution && Object.entries(analytics.planDistribution).length > 0 ? (
                  <div className="space-y-2">
                    {Object.entries(analytics.planDistribution).map(([plan, count]) => (
                      <div key={plan} className="flex items-center justify-between">
                        <span className="text-sm capitalize">{plan}</span>
                        <div className="flex items-center gap-2">
                          <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.max(20, (count / (analytics.totalClients || 1)) * 200)}px` }} />
                          <span className="text-sm font-medium">{count}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">No data yet</p>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  );
};

export default ResellerDashboard;
