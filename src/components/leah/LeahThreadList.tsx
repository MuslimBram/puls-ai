import { useState } from "react";
import { Check, MessageSquare, MoreHorizontal, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useTr } from "@/lib/uiSq";

export type LeahThread = { id: string; title: string; updated_at: string };

/**
 * LEAH conversations: open one to continue it, rename it, delete it, or
 * start a new one.
 */
export function LeahThreadList({
  threads, activeId, onOpen, onNew, onRename, onDelete,
}: {
  threads: LeahThread[];
  activeId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const tr = useTr();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const saveRename = async (id: string) => {
    const title = draft.trim().slice(0, 120);
    if (title) await onRename(id, title);
    setEditing(null);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 py-3">
        <CardTitle className="text-sm">{tr("Conversations")}</CardTitle>
        <Button size="sm" variant="outline" className="h-8" onClick={onNew}>
          <Plus className="mr-1 h-3.5 w-3.5" /> {tr("New conversation")}
        </Button>
      </CardHeader>
      <CardContent className="max-h-80 space-y-1 overflow-y-auto pt-0">
        {threads.length === 0 && <p className="py-3 text-center text-xs text-muted-foreground">{tr("No conversations yet.")}</p>}
        {threads.map((t) => (
          <div key={t.id}
            className={`group flex items-center gap-2 rounded-md border px-3 py-2 ${activeId === t.id ? "border-primary bg-primary/10" : "hover:bg-muted/50"}`}>
            <MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground" />
            {editing === t.id ? (
              <form className="flex flex-1 items-center gap-1" onSubmit={(e) => { e.preventDefault(); void saveRename(t.id); }}>
                <Input autoFocus value={draft} maxLength={120} onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Escape") setEditing(null); }} className="h-7 text-xs" aria-label={tr("Conversation name")} />
                <Button type="submit" size="icon" variant="ghost" className="h-7 w-7" aria-label={tr("Save")}><Check className="h-3.5 w-3.5" /></Button>
                <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={tr("Cancel")} onClick={() => setEditing(null)}><X className="h-3.5 w-3.5" /></Button>
              </form>
            ) : (
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(t.id)}>
                <p className="truncate text-xs font-medium text-foreground">{t.title}</p>
                <p className="text-[10px] text-muted-foreground">{new Date(t.updated_at).toLocaleString()}</p>
              </button>
            )}
            {editing !== t.id && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label={tr("Conversation options")}>
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => onOpen(t.id)}><MessageSquare className="mr-2 h-3.5 w-3.5" />{tr("Open")}</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => { setEditing(t.id); setDraft(t.title); }}><Pencil className="mr-2 h-3.5 w-3.5" />{tr("Rename")}</DropdownMenuItem>
                  <DropdownMenuItem className="text-destructive focus:text-destructive"
                    onClick={() => { if (window.confirm(tr("Delete this conversation? This cannot be undone."))) void onDelete(t.id); }}>
                    <Trash2 className="mr-2 h-3.5 w-3.5" />{tr("Delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
