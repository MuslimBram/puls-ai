import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useToast } from "@/hooks/use-toast";
import { useTr } from "@/lib/uiSq";
import { commentModeOf, withCommentMode, type CommentReplyMode } from "@/lib/commentReplyMode";
import type { Json } from "@/integrations/supabase/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * Where the business decides if its AI answers customers by itself, and whether it also
 * answers public comments under its Facebook and Instagram posts. Both are off until chosen.
 */
export function AutoReplySettings({ canWrite }: { canWrite: boolean }) {
  const tr = useTr();
  const { toast } = useToast();
  const { workspace } = useWorkspace();
  const queryClient = useQueryClient();
  const workspaceId = workspace?.id;
  const [saving, setSaving] = useState(false);

  const { data: config, isLoading } = useQuery({
    queryKey: ["ai-agent-config", workspaceId],
    enabled: !!workspaceId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ai_agent_configs")
        .select("id, auto_reply_enabled, enabled_agents")
        .eq("workspace_id", workspaceId as string)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const [autoReply, setAutoReply] = useState(false);
  const [mode, setMode] = useState<CommentReplyMode>("off");
  useEffect(() => {
    setAutoReply(config?.auto_reply_enabled === true);
    setMode(commentModeOf(config?.enabled_agents));
  }, [config]);

  const save = async (next: { autoReply: boolean; mode: CommentReplyMode }) => {
    if (!workspaceId) return;
    setSaving(true);
    const { error } = await supabase.from("ai_agent_configs").upsert(
      {
        workspace_id: workspaceId,
        auto_reply_enabled: next.autoReply,
        enabled_agents: withCommentMode(config?.enabled_agents, next.mode) as unknown as Json,
      },
      { onConflict: "workspace_id" },
    );
    setSaving(false);
    if (error) {
      setAutoReply(config?.auto_reply_enabled === true);
      setMode(commentModeOf(config?.enabled_agents));
      toast({ title: tr("Could not save"), description: error.message, variant: "destructive" });
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["ai-agent-config", workspaceId] });
    toast({ title: tr("Saved") });
  };

  const disabled = !canWrite || saving || isLoading;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><Bot className="h-5 w-5 text-primary" />{tr("Automatic replies")}</CardTitle>
        <CardDescription>{tr("Your AI answers customers using only this business's own knowledge. Both options are off until you turn them on.")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium">{tr("Reply to messages automatically")}</p>
            <p className="text-xs text-muted-foreground">{tr("WhatsApp, Telegram, email, website chat, Messenger and Instagram messages.")}</p>
          </div>
          <Switch checked={autoReply} disabled={disabled} onCheckedChange={(on) => { setAutoReply(on); void save({ autoReply: on, mode }); }} aria-label={tr("Reply to messages automatically")} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-md">
            <p className="text-sm font-medium">{tr("Comments on Facebook and Instagram posts")}</p>
            <p className="text-xs text-muted-foreground">{tr("Needs automatic replies turned on. A private message can be sent once per comment, within 7 days.")}</p>
          </div>
          <Select value={mode} disabled={disabled || !autoReply} onValueChange={(v) => { const m = v as CommentReplyMode; setMode(m); void save({ autoReply, mode: m }); }}>
            <SelectTrigger className="w-60" aria-label={tr("Comments on Facebook and Instagram posts")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="off">{tr("Do not reply to comments")}</SelectItem>
              <SelectItem value="public">{tr("Reply under the comment")}</SelectItem>
              <SelectItem value="dm">{tr("Reply by private message")}</SelectItem>
              <SelectItem value="both">{tr("Both, under the comment and privately")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </CardContent>
    </Card>
  );
}
