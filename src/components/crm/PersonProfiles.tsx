import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { Search, Merge, Split, User } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useTr } from "@/lib/uiSq";
import { toast } from "@/components/ui/sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";

// The identity tables are newer than the generated Supabase types.
const db = supabase as any;

interface PersonChannel {
  person_id: string;
  display_label: string | null;
  node_id: string;
  channel: string;
  node_type: string;
  identifier: string;
  linkage_type: string;
  linked_at: string;
}

interface Person {
  id: string;
  label: string | null;
  channels: PersonChannel[];
}

interface ProfileMessage {
  id: string;
  channel_type: string;
  direction: string;
  sender_name: string | null;
  message_content: string | null;
  message_timestamp: string;
}

const CHANNEL_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  email: "Email",
  phone: "Phone",
  website_chat: "Website chat",
  messenger: "Messenger",
  facebook: "Messenger",
  instagram: "Instagram",
  youtube: "YouTube",
  sms: "SMS",
};

export const PersonProfiles = () => {
  const tr = useTr();
  const { workspace } = useWorkspace();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [mergePick, setMergePick] = useState<string[]>([]);

  const channelsQuery = useQuery({
    queryKey: ["person-channels", workspace?.id],
    enabled: !!workspace,
    queryFn: async () => {
      const { data, error } = await db
        .from("person_channels")
        .select("person_id, display_label, node_id, channel, node_type, identifier, linkage_type, linked_at")
        .eq("workspace_id", workspace!.id)
        .order("linked_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      return (data ?? []) as PersonChannel[];
    },
  });

  const persons = useMemo<Person[]>(() => {
    const map = new Map<string, Person>();
    for (const row of channelsQuery.data ?? []) {
      const p = map.get(row.person_id) ?? { id: row.person_id, label: row.display_label, channels: [] };
      p.channels.push(row);
      map.set(row.person_id, p);
    }
    const q = search.trim().toLowerCase();
    return Array.from(map.values()).filter((p) =>
      !q || (p.label ?? "").toLowerCase().includes(q) || p.channels.some((c) => c.identifier.toLowerCase().includes(q)),
    );
  }, [channelsQuery.data, search]);

  const person = persons.find((p) => p.id === selected) ?? null;
  // Conversations are keyed by the contact's account on each channel, not by phone/email nodes.
  const actors = (person?.channels ?? []).filter((c) => c.node_type === "provider_actor");

  const messagesQuery = useQuery({
    queryKey: ["person-messages", workspace?.id, selected, actors.map((a) => a.node_id).join(",")],
    enabled: !!workspace && actors.length > 0,
    queryFn: async () => {
      const ids = Array.from(new Set(actors.map((a) => a.identifier)));
      const { data: inbound, error } = await supabase
        .from("inbox_messages")
        .select("thread_id, channel_type, sender_identifier")
        .eq("workspace_id", workspace!.id)
        .eq("direction", "inbound")
        .in("sender_identifier", ids)
        .limit(500);
      if (error) throw error;
      const own = (inbound ?? []).filter((m: any) =>
        actors.some((a) => a.channel === m.channel_type && a.identifier.toLowerCase() === String(m.sender_identifier).toLowerCase()),
      );
      const threadIds = Array.from(new Set(own.map((m: any) => m.thread_id).filter(Boolean)));
      let q = supabase
        .from("inbox_messages")
        .select("id, channel_type, direction, sender_name, message_content, message_timestamp")
        .eq("workspace_id", workspace!.id)
        .order("message_timestamp", { ascending: false })
        .limit(200);
      // Threaded channels bring both sides of the conversation; others only the contact's own messages.
      const byIdent = ids.map((i) => `sender_identifier.eq.${JSON.stringify(i)}`);
      const byThread = threadIds.length ? [`thread_id.in.(${threadIds.join(",")})`] : [];
      q = q.or([...byThread, ...byIdent].join(","));
      const { data, error: err2 } = await q;
      if (err2) throw err2;
      return ((data ?? []) as ProfileMessage[]).filter(
        (m) => m.direction !== "inbound" || actors.some((a) => a.channel === m.channel_type),
      );
    },
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["person-channels"] });
    qc.invalidateQueries({ queryKey: ["person-messages"] });
  };

  const merge = useMutation({
    mutationFn: async ([into, from]: string[]) => {
      const { error } = await db.rpc("merge_canonical_persons", { p_into: into, p_from: from });
      if (error) throw error;
      return into;
    },
    onSuccess: (into) => {
      toast.success(tr("Profiles merged"));
      setMergePick([]);
      setSelected(into);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const split = useMutation({
    mutationFn: async (nodeId: string) => {
      const { error } = await db.rpc("split_identity_node", { p_node: nodeId });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(tr("Channel separated into its own profile"));
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const togglePick = (id: string) =>
    setMergePick((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-2)));

  const labelOf = (p: Person) =>
    p.label || p.channels.find((c) => c.node_type === "provider_actor")?.identifier || p.channels[0]?.identifier;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-foreground">{tr("Customer profiles")}</h2>
          <p className="text-xs text-muted-foreground">
            {tr("Channels are joined automatically only when they share the same phone or email. Join the others yourself.")}
          </p>
        </div>
        <Button
          size="sm"
          disabled={mergePick.length !== 2 || merge.isPending}
          onClick={() => merge.mutate(mergePick)}
        >
          <Merge className="h-4 w-4 mr-1" />
          {tr("Merge")} ({mergePick.length}/2)
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder={tr("Search profiles...")}
              className="pl-8 h-8 text-sm"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="space-y-1 max-h-[600px] overflow-y-auto">
            {channelsQuery.isLoading ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{tr("Loading...")}</p>
            ) : persons.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{tr("No profiles yet")}</p>
            ) : (
              persons.map((p) => {
                const actorChannels = p.channels.filter((c) => c.node_type === "provider_actor");
                return (
                  <Card
                    key={p.id}
                    className={`cursor-pointer transition-colors hover:bg-muted/50 ${selected === p.id ? "ring-1 ring-primary" : ""}`}
                    onClick={() => setSelected(p.id)}
                  >
                    <CardContent className="p-3 flex gap-2">
                      <Checkbox
                        aria-label={tr("Select for merge")}
                        checked={mergePick.includes(p.id)}
                        onClick={(e) => e.stopPropagation()}
                        onCheckedChange={() => togglePick(p.id)}
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-foreground truncate">{labelOf(p)}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {actorChannels.map((c) => (
                            <Badge key={c.node_id} variant="secondary" className="text-xs">
                              {tr(CHANNEL_LABEL[c.channel] ?? c.channel)}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        </div>

        <div className="lg:col-span-2">
          {person ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <User className="h-4 w-4" /> {labelOf(person)}
                </CardTitle>
                <div className="space-y-1 pt-2">
                  {person.channels.map((c) => (
                    <div key={c.node_id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 truncate">
                        <Badge variant="outline" className="mr-2 text-xs">
                          {tr(CHANNEL_LABEL[c.channel] ?? c.channel)}
                        </Badge>
                        {c.identifier}
                      </span>
                      {person.channels.length > 1 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={split.isPending}
                          onClick={() => split.mutate(c.node_id)}
                        >
                          <Split className="h-3.5 w-3.5 mr-1" /> {tr("Separate")}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </CardHeader>
              <CardContent>
                {messagesQuery.isLoading ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">{tr("Loading...")}</p>
                ) : (messagesQuery.data ?? []).length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">{tr("No messages")}</p>
                ) : (
                  <div className="space-y-2 max-h-[520px] overflow-y-auto">
                    {(messagesQuery.data ?? []).map((m) => (
                      <div
                        key={m.id}
                        className={`rounded-md border p-2 text-sm ${m.direction === "outbound" ? "bg-muted/40 ml-8" : "mr-8"}`}
                      >
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>
                            {tr(CHANNEL_LABEL[m.channel_type] ?? m.channel_type)} · {m.sender_name ?? ""}
                          </span>
                          <span>{format(parseISO(m.message_timestamp), "MMM d, HH:mm")}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap break-words text-foreground">{m.message_content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="py-12 text-center text-sm text-muted-foreground">
                {tr("Select a profile to see all its channels and conversations")}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};
