import { useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown, Building2, User } from "lucide-react";
import { useTr } from "@/lib/uiSq";

type Lead = Record<string, any>;
type Business = { workspace_id?: string | null; business_name?: string | null };

const CATEGORIES = [
  { key: "all", label: "All" },
  { key: "hot", label: "Hot" },
  { key: "warm", label: "Warm" },
  { key: "cold", label: "Cold" },
  { key: "unknown", label: "Uncategorized" },
] as const;

const categoryOf = (lead: Lead) => {
  const t = String(lead.intent_type ?? "").toLowerCase();
  return t === "hot" || t === "warm" || t === "cold" ? t : "unknown";
};

const fmt = (value?: string | null) => (value ? new Date(value).toLocaleString() : "—");

/**
 * Admin leads, grouped by the business they were written TO, then listed by
 * who wrote them. Each lead opens to show its details.
 */
export const AdminLeadsGrouped = ({ leads, businesses }: { leads: Lead[]; businesses: Business[] }) => {
  const tr = useTr();
  const [category, setCategory] = useState<string>("all");

  const nameByWorkspace = useMemo(() => {
    const map = new Map<string, string>();
    businesses.forEach((b) => { if (b.workspace_id && b.business_name && !map.has(b.workspace_id)) map.set(b.workspace_id, b.business_name); });
    return map;
  }, [businesses]);

  const groups = useMemo(() => {
    const filtered = leads.filter((l) => category === "all" || categoryOf(l) === category);
    const byBusiness = new Map<string, Lead[]>();
    filtered.forEach((l) => {
      const key = l.workspace_id ?? "none";
      byBusiness.set(key, [...(byBusiness.get(key) ?? []), l]);
    });
    return Array.from(byBusiness.entries())
      .map(([workspaceId, items]) => ({
        workspaceId,
        name: nameByWorkspace.get(workspaceId) ?? tr("Business without profile"),
        items,
      }))
      .sort((a, b) => b.items.length - a.items.length);
  }, [leads, category, nameByWorkspace, tr]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: leads.length, hot: 0, warm: 0, cold: 0, unknown: 0 };
    leads.forEach((l) => { c[categoryOf(l)] += 1; });
    return c;
  }, [leads]);

  return (
    <Card>
      <CardContent className="space-y-4 pt-4">
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <Button key={c.key} size="sm" variant={category === c.key ? "default" : "outline"} onClick={() => setCategory(c.key)}>
              {tr(c.label)} <span className="ml-1 opacity-70">({counts[c.key] ?? 0})</span>
            </Button>
          ))}
        </div>

        {groups.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{tr("No leads in this category.")}</p>}

        {groups.map((group) => (
          <Collapsible key={group.workspaceId} defaultOpen={groups.length <= 2}>
            <div className="rounded-lg border border-border">
              <CollapsibleTrigger className="group flex w-full items-center gap-2 p-3 text-left">
                <Building2 className="h-4 w-4 text-primary" />
                <span className="flex-1 text-sm font-semibold text-foreground">{tr("To")}: {group.name}</span>
                <Badge variant="secondary">{group.items.length} {tr("leads")}</Badge>
                <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="space-y-2 border-t border-border p-3">
                  {group.items.map((l) => (
                    <Collapsible key={l.id}>
                      <div className="rounded-md border border-border">
                        <CollapsibleTrigger className="group flex w-full items-center gap-3 p-3 text-left">
                          <User className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-foreground">{tr("From")}: {l.source_name || l.contact_identifier || tr("Unknown")}</p>
                            <p className="truncate text-xs text-muted-foreground">{l.message_content}</p>
                          </div>
                          <Badge variant="outline" className="hidden sm:inline-flex">{l.channel_type || l.source_type || "—"}</Badge>
                          <Badge variant="secondary">{Math.round(Number(l.intent_score ?? 0) * 100)}%</Badge>
                          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <dl className="grid gap-x-4 gap-y-2 border-t border-border p-3 text-xs sm:grid-cols-2">
                            <div className="sm:col-span-2"><dt className="text-muted-foreground">{tr("Message")}</dt><dd className="whitespace-pre-wrap text-foreground">{l.message_content || "—"}</dd></div>
                            <div><dt className="text-muted-foreground">{tr("Contact")}</dt><dd className="text-foreground">{l.contact_identifier || "—"}</dd></div>
                            <div><dt className="text-muted-foreground">{tr("Channel")}</dt><dd className="text-foreground">{l.channel_type || l.source_type || "—"}</dd></div>
                            <div><dt className="text-muted-foreground">{tr("Category")}</dt><dd className="text-foreground">{tr(CATEGORIES.find((c) => c.key === categoryOf(l))?.label ?? "")}</dd></div>
                            <div><dt className="text-muted-foreground">{tr("Urgency")}</dt><dd className="text-foreground">{l.urgency_level || "—"}</dd></div>
                            <div><dt className="text-muted-foreground">{tr("Status")}</dt><dd className="text-foreground">{l.status || "—"}</dd></div>
                            <div><dt className="text-muted-foreground">{tr("Suggested action")}</dt><dd className="text-foreground">{l.recommended_action || "—"}</dd></div>
                            <div><dt className="text-muted-foreground">{tr("Message date")}</dt><dd className="text-foreground">{fmt(l.message_date)}</dd></div>
                            <div><dt className="text-muted-foreground">{tr("Last contacted")}</dt><dd className="text-foreground">{fmt(l.last_contacted_at)}</dd></div>
                            {l.suggested_reply && (
                              <div className="sm:col-span-2"><dt className="text-muted-foreground">{tr("Suggested reply")}</dt><dd className="whitespace-pre-wrap text-foreground">{l.suggested_reply}</dd></div>
                            )}
                          </dl>
                        </CollapsibleContent>
                      </div>
                    </Collapsible>
                  ))}
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        ))}
      </CardContent>
    </Card>
  );
};
