import { useTr } from "@/lib/uiSq";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useBusinessProfile } from "@/hooks/useBusinessProfile";
import { useLeads } from "@/hooks/useLeads";
import { useChannels } from "@/hooks/useChannels";
import { useKeywords } from "@/hooks/useKeywords";
import { useInbox } from "@/hooks/useInbox";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useFeatureGating } from "@/hooks/useFeatureGating";
import { useRolePermissions } from "@/hooks/useRolePermissions";
import { useConversionTracking } from "@/hooks/useConversionTracking";
import { UsageIndicator } from "@/components/UsageIndicator";
import { OnboardingWizard } from "@/components/OnboardingWizard";
import { GrowthAssistant } from "@/components/GrowthAssistant";
import { ActivationChecklist } from "@/components/ActivationChecklist";
import { TrialExtendedBanner } from "@/components/TrialExtendedBanner";
import { WalkthroughVideo } from "@/components/WalkthroughVideo";
import { PlanStatusCard } from "@/components/PlanStatusCard";
import { RetentionHealthCard } from "@/components/RetentionHealthCard";
import { RevenueOpportunities } from "@/components/RevenueOpportunities";
import { GrowthProgressIndicator } from "@/components/GrowthProgressIndicator";
import { SafeRender } from "@/components/SafeRender";
import { RoleDashboardWidgets } from "@/components/RoleDashboardWidgets";
import { IndustryPackWidgets } from "@/components/dashboard/IndustryPackWidgets";
import { AdsSpendWidget } from "@/components/dashboard/AdsSpendWidget";
import { ActivityFeedCard, DealsSnapshotCard, MoreToolsCard, PendingActionsCard, PipelineSnapshotCard, QuickActions, RecentConversationsCard } from "@/components/dashboard/DashboardOperations";
import { WithdrawalRequestPanel } from "@/components/WithdrawalRequestPanel";
import { TrialExpiredGate } from "@/components/TrialExpiredGate";
import { GuidedTour } from "@/components/GuidedTour";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { Button } from "@/components/ui/button";
import {
  MessageSquare,
  Users,
  Building2,
  TrendingUp,
  Inbox,
  Target,
  Zap,
} from "lucide-react";
import { format } from "date-fns";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";

const Dashboard = () => {
  const tr = useTr();
  const { profile, isLoading } = useBusinessProfile();
  const { leads } = useLeads();
  const { channels } = useChannels();
  const { keywords } = useKeywords();
  const { messages } = useInbox();
  const { plan, checkLimit, subscription } = useFeatureGating();
  const { track } = useConversionTracking();
  const { roles, isSuperAdmin } = useRolePermissions();
  const isPlatformAdmin = roles.includes("admin") || roles.includes("super_admin");
  const isPlatformOwner = isSuperAdmin;
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { switchWorkspace } = useWorkspace();
  const focusId = searchParams.get("business");
  type BusinessRow = { workspace_id: string; name: string | null; business_name: string | null; industry: string | null; created_at: string; my_role: string; member_count: number; lead_count: number; thread_count: number; owner_email: string | null };
  const { data: platformBusinesses = [], isLoading: businessesLoading } = useQuery({
    queryKey: ["admin-business-overview", roles],
    enabled: isPlatformAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_business_overview" as any);
      if (error) throw error;
      return (data ?? []) as BusinessRow[];
    },
  });
  // An admin who manages exactly one business goes straight to that business's own dashboard.
  const singleBusinessId = isPlatformAdmin && !isPlatformOwner && !businessesLoading && platformBusinesses.length === 1 ? platformBusinesses[0].workspace_id : null;
  const showBusinessDashboard = !isPlatformAdmin || !!focusId || !!singleBusinessId;
  useEffect(() => {
    const id = focusId || singleBusinessId;
    if (isPlatformAdmin && id) switchWorkspace(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, singleBusinessId, isPlatformAdmin]);

  // Owner & Admins pick one person; only that person's businesses are listed.
  // Default: the signed-in person's own businesses.
  const { user: authUser } = useAuth();
  const myEmail = (authUser?.email ?? "").toLowerCase();
  const owners = useMemo(() => {
    const set = new Set<string>();
    platformBusinesses.forEach((b) => { if (b.owner_email) set.add(b.owner_email.toLowerCase()); });
    return Array.from(set).sort((a, b) => (a === myEmail ? -1 : b === myEmail ? 1 : a.localeCompare(b)));
  }, [platformBusinesses, myEmail]);
  const [selectedOwner, setSelectedOwner] = useState<string>("");
  const activeOwner = selectedOwner || (owners.includes(myEmail) ? myEmail : owners[0] ?? "");
  const visibleBusinesses = owners.length === 0
    ? platformBusinesses
    : platformBusinesses.filter((b) => (b.owner_email ?? "").toLowerCase() === activeOwner);

  // Owner only: the platform admins and the businesses each one manages.
  // Admins see no other admin and only the businesses assigned to them.
  type AdminRow = { user_id: string; email: string };
  type AssignmentRow = { id: string; workspace_id: string; user_id: string };
  const { data: platformAdmins = [] } = useQuery({
    queryKey: ["owner-platform-admins"],
    enabled: isPlatformOwner,
    queryFn: async () => {
      const [{ data: roleRows, error: roleError }, { data: users, error: usersError }] = await Promise.all([
        supabase.from("user_roles").select("user_id, role").in("role", ["admin", "super_admin"]),
        supabase.rpc("platform_registration_directory" as any),
      ]);
      if (roleError) throw roleError;
      if (usersError) throw usersError;
      const owners = new Set((roleRows ?? []).filter((r) => r.role === "super_admin").map((r) => r.user_id));
      const emails = new Map(((users ?? []) as Array<{ id: string; email: string }>).map((u) => [u.id, u.email]));
      return [...new Set((roleRows ?? []).filter((r) => r.role === "admin" && !owners.has(r.user_id)).map((r) => r.user_id))]
        .map((id) => ({ user_id: id, email: emails.get(id) ?? id.slice(0, 8) })) as AdminRow[];
    },
  });
  const { data: adminAssignments = [], refetch: refetchAssignments } = useQuery({
    queryKey: ["owner-admin-assignments", platformAdmins.map((a) => a.user_id).join(",")],
    enabled: isPlatformOwner && platformAdmins.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("workspace_access_assignments" as any)
        .select("id, workspace_id, user_id").eq("is_active", true)
        .in("user_id", platformAdmins.map((a) => a.user_id));
      if (error) throw error;
      return (data ?? []) as unknown as AssignmentRow[];
    },
  });
  const assignBusiness = async (workspaceId: string, adminId: string) => {
    const { error } = await supabase.from("workspace_access_assignments" as any)
      .insert({ workspace_id: workspaceId, user_id: adminId, access_role: "manager", assigned_by: authUser?.id });
    if (error) toast.error(error.message); else { toast.success(tr("Business assigned to the admin")); refetchAssignments(); }
  };
  const unassignBusiness = async (assignmentId: string) => {
    const { error } = await supabase.from("workspace_access_assignments" as any).delete().eq("id", assignmentId);
    if (error) toast.error(error.message); else refetchAssignments();
  };

  const { data: knowledgeCount } = useQuery({
    queryKey: ["knowledge-count", profile?.user_id],
    queryFn: async () => {
      const { count } = await supabase
        .from("knowledge_chunks")
        .select("id", { count: "exact", head: true })
        .eq("user_id", profile!.user_id);
      return count ?? 0;
    },
    enabled: !!profile?.user_id,
  });

  const { data: unreadTotal } = useQuery({
    queryKey: ["unread-count", profile?.user_id],
    queryFn: async () => {
      const { count } = await supabase
        .from("inbox_messages")
        .select("id", { count: "exact", head: true })
        .eq("user_id", profile!.user_id)
        .eq("is_unread", true);
      return count ?? 0;
    },
    enabled: !!profile?.user_id,
  });

  const { data: automationCount } = useQuery({
    queryKey: ["automation-count", profile?.user_id],
    queryFn: async () => {
      const { count } = await supabase
        .from("automation_workflows")
        .select("id", { count: "exact", head: true })
        .eq("user_id", profile!.user_id);
      return count ?? 0;
    },
    enabled: !!profile?.user_id,
  });

  useEffect(() => {
    track("plan_page_view", { page: "dashboard" });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const recentLeads = leads?.slice(0, 5) ?? [];
  const thisWeek = (leads ?? []).filter((l) => {
    try {
      const d = new Date(l.message_date);
      return Date.now() - d.getTime() < 7 * 24 * 60 * 60 * 1000;
    } catch { return false; }
  }).length;
  const unreadCount = unreadTotal ?? (messages ?? []).filter((m) => m.is_unread).length;
  const hasTelegram = (channels ?? []).some((c) => c.channel_type === "telegram" && c.is_enabled);

  if (!showBusinessDashboard) {
    return (
      <DashboardLayout>
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
              <Building2 className="h-6 w-6 text-primary" />
              {isPlatformOwner ? "Platform Businesses" : tr("My Businesses")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {isPlatformOwner
                ? tr("Choose a person to see only their businesses. You can open your own businesses; for other people's businesses you see progress only, unless the business approves your access.")
                : tr("Only your own businesses and those the Owner assigned you to manage.")}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {owners.length > 1 && (
                <Select value={activeOwner} onValueChange={setSelectedOwner}>
                  <SelectTrigger className="h-9 w-72"><SelectValue placeholder={tr("Choose person")} /></SelectTrigger>
                  <SelectContent>
                    {owners.map((email) => (
                      <SelectItem key={email} value={email}>{email === myEmail ? `${email} (${tr("you")})` : email}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Button asChild><Link to="/businesses/new"><Building2 className="mr-2 h-4 w-4" />Shto biznes</Link></Button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {businessesLoading ? (
              <Card><CardContent className="pt-6 text-sm text-muted-foreground">{tr("Loading businesses…")}</CardContent></Card>
            ) : visibleBusinesses.length === 0 ? (
              <Card className="sm:col-span-2 lg:col-span-3">
                <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
                  <Building2 className="h-10 w-10 text-muted-foreground/50" />
                  <p className="text-sm text-muted-foreground">{tr("No business workspaces are available yet.")}</p>
                  <Button asChild variant="outline"><Link to="/admin">{tr("Open Admin Panel")}</Link></Button>
                </CardContent>
              </Card>
            ) : (
              visibleBusinesses.map((business) => (
                <Card key={business.workspace_id}>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-primary" />
                      {business.business_name || business.name || "Business workspace"}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-md border border-border p-2"><p className="text-lg font-semibold text-foreground">{business.lead_count}</p><p className="text-[11px] text-muted-foreground">Leads</p></div>
                      <div className="rounded-md border border-border p-2"><p className="text-lg font-semibold text-foreground">{business.thread_count}</p><p className="text-[11px] text-muted-foreground">Conversations</p></div>
                      <div className="rounded-md border border-border p-2"><p className="text-lg font-semibold text-foreground">{business.member_count}</p><p className="text-[11px] text-muted-foreground">Members</p></div>
                    </div>
                    {isPlatformOwner && platformAdmins.length > 0 && (() => {
                      const assigned = adminAssignments.filter((a) => a.workspace_id === business.workspace_id);
                      const free = platformAdmins.filter((a) => !assigned.some((x) => x.user_id === a.user_id));
                      return (
                        <div className="space-y-2 rounded-md border border-border p-2">
                          <p className="text-xs font-medium text-muted-foreground">{tr("Admins managing this business")}</p>
                          {assigned.length === 0 && <p className="text-xs text-muted-foreground">{tr("No admin yet")}</p>}
                          {assigned.map((a) => (
                            <div key={a.id} className="flex items-center justify-between gap-2 text-xs">
                              <span className="truncate">{platformAdmins.find((p) => p.user_id === a.user_id)?.email}</span>
                              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => unassignBusiness(a.id)}>{tr("Remove")}</Button>
                            </div>
                          ))}
                          {free.length > 0 && (
                            <Select value="" onValueChange={(id) => assignBusiness(business.workspace_id, id)}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder={tr("Assign to an admin")} /></SelectTrigger>
                              <SelectContent>
                                {free.map((a) => <SelectItem key={a.user_id} value={a.user_id}>{a.email}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          )}
                        </div>
                      );
                    })()}
                    {business.my_role === "platform" ? (
                      <p className="rounded-md border border-dashed border-border p-2 text-center text-xs text-muted-foreground">
                        {tr("Progress only. Access to this business's options requires the business's approval.")}
                      </p>
                    ) : (
                      <Button size="sm" className="w-full" onClick={() => { switchWorkspace(business.workspace_id); navigate(`/dashboard?business=${business.workspace_id}`); }}>
                        {tr("Open")}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ))
            )}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{tr("Personal role")}</CardTitle>
              <CardDescription>
                {tr("Your platform role is separate from a business profile. You can assist authorized businesses as a worker, influencer, collaborator, or caretaker.")}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button asChild variant="outline"><Link to="/managed-businesses">{tr("Managed Businesses")}</Link></Button>
              <Button asChild variant="outline"><Link to="/admin">{tr("Administration")}</Link></Button>
              <Button asChild variant="outline"><Link to="/support">{tr("Notifications & Support")}</Link></Button>
            </CardContent>
          </Card>
        </div>
      </DashboardLayout>
    );
  }

  const leadsUsage = checkLimit("leadsPerMonth", subscription?.leads_used ?? (leads ?? []).length);
  const channelsUsage = checkLimit("channels", (channels ?? []).length);
  const keywordsUsage = checkLimit("keywords", (keywords ?? []).length);

  return (
    <DashboardLayout>
      <GuidedTour />
      <TrialExpiredGate>
      <h1 className="sr-only">Dashboard — Pulse AI</h1>
      {isPlatformAdmin && focusId && platformBusinesses.length > 1 && (
        <Button asChild variant="ghost" size="sm" className="mb-2"><Link to="/dashboard">← {tr("My Businesses")}</Link></Button>
      )}
      <div className="space-y-6">
        {!isLoading && (
          <>
            <SafeRender label="Trial Extended Banner">
              <TrialExtendedBanner />
            </SafeRender>
            <SafeRender label="Activation Checklist">
              <ActivationChecklist />
            </SafeRender>
            <SafeRender label="Walkthrough Video">
              <WalkthroughVideo />
            </SafeRender>
            <SafeRender label="Onboarding Wizard">
              <OnboardingWizard />
            </SafeRender>
          </>
        )}

        <QuickActions />

        <SafeRender label="Growth Assistant">
          <GrowthAssistant />
        </SafeRender>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="flex items-center gap-3 pt-6">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                <Users className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold text-foreground">{(leads ?? []).length}</p>
                <p className="text-xs text-muted-foreground">{tr("Total Leads")}</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center gap-3 pt-6">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent/10">
                <TrendingUp className="h-5 w-5 text-accent" />
              </div>
              <div>
                <p className="text-2xl font-bold text-foreground">{thisWeek}</p>
                <p className="text-xs text-muted-foreground">{tr("This Week")}</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center gap-3 pt-6">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-secondary">
                <Inbox className="h-5 w-5 text-secondary-foreground" />
              </div>
              <div>
                <p className="text-2xl font-bold text-foreground">{unreadCount}</p>
                <p className="text-xs text-muted-foreground">{tr("Unread")}</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-center gap-3 pt-6">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-destructive/10">
                <MessageSquare className="h-5 w-5 text-destructive" />
              </div>
              <div>
                <p className="text-2xl font-bold text-foreground">{(channels ?? []).length}</p>
                <p className="text-xs text-muted-foreground">{tr("Channels")}</p>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <SafeRender label="Pending Actions">
            <PendingActionsCard />
          </SafeRender>
          <SafeRender label="Recent Conversations">
            <RecentConversationsCard />
          </SafeRender>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <SafeRender label="Pipeline">
            <PipelineSnapshotCard />
          </SafeRender>
          <SafeRender label="Deals">
            <DealsSnapshotCard />
          </SafeRender>
        </div>

        {/* Plan Status + Health + Growth Progress */}
        <div className="grid gap-4 lg:grid-cols-3">
          <SafeRender label="Plan Status">
            <PlanStatusCard />
          </SafeRender>
          <SafeRender label="Retention Health">
            <RetentionHealthCard />
          </SafeRender>
          <SafeRender label="Growth Progress">
            <GrowthProgressIndicator />
          </SafeRender>
        </div>

        {/* Role-specific widgets */}
        <SafeRender label="Role Dashboard">
          <RoleDashboardWidgets />
        </SafeRender>

        {/* Industry Pack Widgets */}
        <SafeRender label="Industry Pack Widgets">
          <IndustryPackWidgets />
        </SafeRender>


        {/* Portfolio & Withdrawal */}
        <SafeRender label="Withdrawal Panel">
          <WithdrawalRequestPanel />
        </SafeRender>

        {/* Revenue Opportunities */}
        <SafeRender label="Revenue Opportunities">
          <RevenueOpportunities />
        </SafeRender>

        {/* Usage & Plan */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Zap className="h-5 w-5 text-primary" />
              {tr("Plan Usage")} — {plan?.name ?? tr("Loading...")}
            </CardTitle>
            <CardDescription>
              {tr("Your current usage against plan limits.")}
              <Link to="/pricing" className="ml-2 text-primary hover:underline text-xs">{tr("View Plans")}</Link>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-3">
              <UsageIndicator label={tr("Leads")} current={leadsUsage.current} limit={leadsUsage.limit} />
              <UsageIndicator label={tr("Channels")} current={channelsUsage.current} limit={channelsUsage.limit} />
              <UsageIndicator label={tr("Keywords")} current={keywordsUsage.current} limit={keywordsUsage.limit} />
            </div>
          </CardContent>
        </Card>

        {/* Ad Spend — Meta + Google */}
        <SafeRender label="Ad Spend">
          <AdsSpendWidget />
        </SafeRender>

        <div className="grid gap-6 lg:grid-cols-2">
          <SafeRender label="Connected Channels">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">{tr("Connected Channels")}</CardTitle>
                <CardDescription>{tr("Manage your communication channels")}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {(channels ?? []).length === 0 ? (
                  <div className="flex flex-col items-center py-4 text-center">
                    <p className="text-sm text-muted-foreground mb-2">{tr("No channels connected")}</p>
                    <Link to="/connections"><Button size="sm" variant="outline">{tr("Add Channel")}</Button></Link>
                  </div>
                ) : (
                  (channels ?? []).slice(0, 5).map((ch) => (
                    <div key={ch.id} className="flex items-center justify-between rounded-lg border border-border p-3">
                      <div className="flex items-center gap-3">
                        <span className="text-sm font-medium text-foreground">{ch.channel_name}</span>
                        <Badge variant="secondary" className="text-xs">{ch.channel_type}</Badge>
                      </div>
                      {!ch.is_enabled ? (
                        <Badge variant="secondary">{tr("Disabled")}</Badge>
                      ) : (ch as any).reconnect_required || (ch as any).connection_status === "disconnected" || (ch as any).connection_status === "error" ? (
                        <Link to="/connections" title={(ch as any).last_error ?? undefined}>
                          <Badge variant="destructive">{tr("Needs reconnecting")}</Badge>
                        </Link>
                      ) : (ch as any).last_error ? (
                        <Badge variant="outline" className="border-yellow-500/50 text-yellow-700" title={(ch as any).last_error}>
                          {tr("Active, with errors")}
                        </Badge>
                      ) : (
                        <Badge variant="default">{tr("Active")}</Badge>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </SafeRender>

          <SafeRender label="Recent Leads">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">{tr("Recent Leads")}</CardTitle>
                <CardDescription>{tr("Latest discovered leads")}</CardDescription>
              </CardHeader>
              <CardContent>
                {recentLeads.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-8 text-center">
                    <Target className="mb-3 h-10 w-10 text-muted-foreground/40" />
                    <p className="text-sm text-muted-foreground">{tr("No leads yet")}</p>
                    <p className="text-xs text-muted-foreground">{tr("Add keywords to start discovering leads")}</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {recentLeads.map((l) => (
                      <div key={l.id} className="rounded-lg border border-border p-3">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-xs font-medium text-muted-foreground">{l.source_name}</span>
                          <Badge variant="secondary" className="text-xs">{l.source_type}</Badge>
                          <span className="text-xs text-muted-foreground">
                            {(() => { try { return format(new Date(l.message_date), "MMM d"); } catch { return "—"; } })()}
                          </span>
                          {l.intent_score != null && (
                            <Badge variant="outline" className="text-xs ml-auto">
                              {Math.round(Number(l.intent_score) * 100)}%
                            </Badge>
                          )}
                        </div>
                        <p className="text-sm text-foreground line-clamp-1">{l.message_content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </SafeRender>
        </div>

        <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
          <SafeRender label="Activity">
            <ActivityFeedCard />
          </SafeRender>
          <SafeRender label="More Tools">
            <MoreToolsCard />
          </SafeRender>
        </div>
      </div>
      </TrialExpiredGate>
    </DashboardLayout>
  );
};

export default Dashboard;
