import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Check, Download, Link2, MessageSquare, MoreHorizontal, Pencil, Pin, PinOff, Plus, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useTr } from "@/lib/uiSq";

export type LeahThread = { id: string; title: string; updated_at: string; pinned_at?: string | null; archived_at?: string | null };

/**
 * LEAH conversations: search, open, share, rename, pin, download, archive or
 * delete one, or start a new one.
 */
export function LeahThreadList({
  threads, activeId, onOpen, onNew, onRename, onDelete, onPin, onArchive, onShare, onDownload, compact = false,
}: {
  threads: LeahThread[];
  activeId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onPin: (id: string, pinned: boolean) => Promise<void>;
  onArchive: (id: string, archived: boolean) => Promise<void>;
  onShare: (id: string) => Promise<void>;
  onDownload: (id: string) => Promise<void>;
  /** Sidebar look: no card, search always visible, taller list. */
  compact?: boolean;
}) {
  const tr = useTr();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);

  const saveRename = async (id: string) => {
    const title = draft.trim().slice(0, 120);
    if (title) await onRename(id, title);
    setEditing(null);
  };

  const archivedCount = threads.filter((t) => t.archived_at).length;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return threads
      .filter((t) => (showArchived ? !!t.archived_at : !t.archived_at))
      .filter((t) => !q || t.title.toLowerCase().includes(q))
      .sort((a, b) => Number(!!b.pinned_at) - Number(!!a.pinned_at) || b.updated_at.localeCompare(a.updated_at));
  }, [threads, query, showArchived]);

  const archivedToggle = (
    <>
          {(archivedCount > 0 || showArchived) && (
            <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setShowArchived((v) => !v)}>
              {showArchived ? <><MessageSquare className="mr-1 h-3.5 w-3.5" />{tr("Back to conversations")}</> : <><Archive className="mr-1 h-3.5 w-3.5" />{tr("Archived")} ({archivedCount})</>}
            </Button>
          )}
    </>
  );
  const listBody = (
    <>
        {(compact || threads.length > 5) && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <Input id={compact ? "leah-thread-search" : undefined} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Search conversations")} aria-label={tr("Search conversations")} className="h-8 pl-8 text-xs" />
          </div>
        )}
        <div className={compact ? "max-h-[55vh] space-y-1 overflow-y-auto" : "max-h-80 space-y-1 overflow-y-auto"}>
          {visible.length === 0 && <p className="py-3 text-center text-xs text-muted-foreground">{query ? tr("No conversation matches the search.") : showArchived ? tr("No archived conversations.") : tr("No conversations yet.")}</p>}
          {visible.map((t) => (
            <div key={t.id}
              className={`group flex items-center gap-2 rounded-md border px-3 py-2 ${activeId === t.id ? "border-primary bg-primary/10" : "hover:bg-muted/50"}`}>
              {t.pinned_at ? <Pin className="h-4 w-4 shrink-0 text-primary" aria-label={tr("Pinned")} /> : <MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground" />}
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
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuItem onClick={() => onOpen(t.id)}><MessageSquare className="mr-2 h-3.5 w-3.5" />{tr("Open")}</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void onShare(t.id)}><Link2 className="mr-2 h-3.5 w-3.5" />{tr("Share")}</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => { setEditing(t.id); setDraft(t.title); }}><Pencil className="mr-2 h-3.5 w-3.5" />{tr("Rename")}</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void onPin(t.id, !t.pinned_at)}>
                      {t.pinned_at ? <><PinOff className="mr-2 h-3.5 w-3.5" />{tr("Unpin")}</> : <><Pin className="mr-2 h-3.5 w-3.5" />{tr("Pin")}</>}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void onDownload(t.id)}><Download className="mr-2 h-3.5 w-3.5" />{tr("Download")}</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void onArchive(t.id, !t.archived_at)}>
                      {t.archived_at ? <><ArchiveRestore className="mr-2 h-3.5 w-3.5" />{tr("Unarchive")}</> : <><Archive className="mr-2 h-3.5 w-3.5" />{tr("Archive")}</>}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-destructive focus:text-destructive"
                      onClick={() => { if (window.confirm(tr("Delete this conversation? This cannot be undone."))) void onDelete(t.id); }}>
                      <Trash2 className="mr-2 h-3.5 w-3.5" />{tr("Delete")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          ))}
        </div>
    </>
  );

  if (compact) {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{showArchived ? tr("Archived conversations") : tr("Conversations")}</h2>
          {archivedToggle}
        </div>
        {listBody}
      </div>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 py-3">
        <CardTitle className="text-sm">{showArchived ? tr("Archived conversations") : tr("Conversations")}</CardTitle>
        <div className="flex items-center gap-2">
{archivedToggle}
          <Button size="sm" variant="outline" className="h-8" onClick={onNew}>
            <Plus className="mr-1 h-3.5 w-3.5" /> {tr("New conversation")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2 pt-0">
{listBody}
      </CardContent>
    </Card>
  );
}
