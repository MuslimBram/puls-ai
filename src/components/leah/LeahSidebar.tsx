import { type ComponentProps } from "react";
import { AudioLines, Clock, Image as ImageIcon, Layers, MoreHorizontal, Plug, Plus, Search, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { LeahThreadList } from "@/components/leah/LeahThreadList";
import { useTr } from "@/lib/uiSq";
import { openPanelPage } from "@/lib/layoutPanels";

type ThreadListProps = Omit<ComponentProps<typeof LeahThreadList>, "compact">;

type Props = ThreadListProps & {
  /** Starts a generation mode in the chat. */
  onMode: (mode: "image" | "video" | "voice") => void;
  /** Opens the right-hand work panel (results and sources). */
  onOpenPanel: () => void;
};

const item = "flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-sm text-foreground hover:bg-muted";

/** The left side of LEAH: quick actions, then the list of conversations (newest first). */
export function LeahSidebar({ onMode, onOpenPanel, ...list }: Props) {
  const tr = useTr();
  const focusSearch = () => document.getElementById("leah-thread-search")?.focus();
  return (
    <nav aria-label="LEAH" className="flex w-full shrink-0 flex-col gap-4 lg:w-60 lg:overflow-y-auto">
      <div className="space-y-0.5">
        <button type="button" className={item} onClick={list.onNew}><Plus className="h-4 w-4" />{tr("New conversation")}</button>
        <button type="button" className={item} onClick={focusSearch}><Search className="h-4 w-4" />{tr("Search")}</button>
        <button type="button" className={item} onClick={onOpenPanel}><Layers className="h-4 w-4" />{tr("Results")}</button>
        <button type="button" className={item} onClick={() => openPanelPage("/automations")}><Clock className="h-4 w-4" />{tr("Scheduled")}</button>
        <button type="button" className={item} onClick={() => openPanelPage("/leah/plugins")}><Plug className="h-4 w-4" />{tr("Plugins")}</button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={item}><MoreHorizontal className="h-4 w-4" />{tr("More")}</button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuItem onClick={() => onMode("image")}><ImageIcon className="mr-2 h-4 w-4" />{tr("Create image")}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onMode("video")}><Video className="mr-2 h-4 w-4" />{tr("Create video")}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onMode("voice")}><AudioLines className="mr-2 h-4 w-4" />{tr("Create voice")}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => openPanelPage("/media-studio")}>Media Studio</DropdownMenuItem>
            <DropdownMenuItem onClick={() => openPanelPage("/deep-analytics")}>{tr("Deep research")}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => openPanelPage("/knowledge-base")}>{tr("Knowledge base")}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => openPanelPage("/connections")}>{tr("Connections (Canva and others)")}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => openPanelPage("/leah/providers")}>{tr("Connect an AI with your own key")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <LeahThreadList {...list} compact />
    </nav>
  );
}
