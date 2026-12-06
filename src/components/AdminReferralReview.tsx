import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/components/ui/sonner";
import { format } from "date-fns";

type CaseRow = {
  id: string;
  workspace_id: string;
  claimed_partner_id: string;
  matched_workspace_id: string;
  match_reason: string;
  status: "pending_review" | "confirmed_spam" | "released";
  explanation: string;
  reviewed_at: string | null;
  created_at: string;
};

const REASON_LABEL: Record<string, string> = {
  name: "Business name",
  maps_address: "Maps address",
  email: "Email",
  social: "Social profile",
};

const STATUS_LABEL: Record<CaseRow["status"], string> = {
  pending_review: "Pending review",
  confirmed_spam: "Confirmed spam",
  released: "Released",
};

export const AdminReferralReview = () => {
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["admin-referral-review"],
    queryFn: async () => {
      const { data: cases, error } = await (supabase.from("referral_attribution_log" as any) as any)
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      const rows = (cases ?? []) as CaseRow[];
      const wsIds = Array.from(new Set(rows.flatMap((c) => [c.workspace_id, c.matched_workspace_id])));
      const partnerIds = Array.from(new Set(rows.map((c) => c.claimed_partner_id)));
      const names: Record<string, string> = {};
      const partners: Record<string, string> = {};
      if (wsIds.length) {
        const { data: profs } = await supabase
          .from("business_profiles")
          .select("workspace_id, business_name")
          .in("workspace_id", wsIds);
        (profs ?? []).forEach((p: any) => { names[p.workspace_id] = p.business_name; });
      }
      if (partnerIds.length) {
        const { data: ps } = await supabase
          .from("partner_accounts")
          .select("id, partner_name")
          .in("id", partnerIds);
        (ps ?? []).forEach((p: any) => { partners[p.id] = p.partner_name; });
      }
      return { rows, names, partners };
    },
  });

  const review = useMutation({
    mutationFn: async ({ id, release }: { id: string; release: boolean }) => {
      const { error } = await supabase.rpc("review_referral_case" as any, { p_log: id, p_release: release } as any);
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      toast.success(v.release ? "Referral released to the referrer" : "Marked as spam; referral stays detached");
      queryClient.invalidateQueries({ queryKey: ["admin-referral-review"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not save the decision"),
  });

  const rows = data?.rows ?? [];
  const pending = rows.filter((r) => r.status === "pending_review");
  const done = rows.filter((r) => r.status !== "pending_review");
  const nm = (id: string) => data?.names[id] ?? id.slice(0, 8);

  const renderRow = (c: CaseRow, actions: boolean) => (
    <div key={c.id} className="rounded-lg border border-border p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="text-sm font-medium">
          {nm(c.workspace_id)} <span className="text-muted-foreground">looks like</span> {nm(c.matched_workspace_id)}
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">{REASON_LABEL[c.match_reason] ?? c.match_reason}</Badge>
          <Badge variant={c.status === "pending_review" ? "secondary" : "outline"}>{STATUS_LABEL[c.status]}</Badge>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Claimed by: {data?.partners[c.claimed_partner_id] ?? c.claimed_partner_id.slice(0, 8)} · {format(new Date(c.created_at), "PPp")}
      </p>
      <p className="text-xs text-muted-foreground">{c.explanation}</p>
      {actions && (
        <div className="flex gap-2">
          <Button size="sm" disabled={review.isPending} onClick={() => review.mutate({ id: c.id, release: true })}>
            Release (business is new)
          </Button>
          <Button size="sm" variant="destructive" disabled={review.isPending} onClick={() => review.mutate({ id: c.id, release: false })}>
            Confirm spam
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Referral review</CardTitle>
        <CardDescription>
          Referrals held because the new business looks like one already registered. Releasing gives the referral back to the
          referrer; confirming spam keeps it detached (no commission).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {!isLoading && rows.length === 0 && <p className="text-sm text-muted-foreground">No referral cases yet.</p>}
        {pending.length > 0 && <p className="text-sm font-medium">Pending ({pending.length})</p>}
        {pending.map((c) => renderRow(c, true))}
        {done.length > 0 && <p className="text-sm font-medium pt-2">Reviewed ({done.length})</p>}
        {done.map((c) => renderRow(c, false))}
      </CardContent>
    </Card>
  );
};
