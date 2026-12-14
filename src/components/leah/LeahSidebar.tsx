import { type ComponentProps } from "react";
import { Link } from "react-router-dom";
import { AudioLines, Clock, Image as ImageIcon, Layers, MoreHorizontal, Plug, Plus, Search, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { LeahThreadList } from "@/components/leah/LeahThreadList";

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
  const focusSearch = () => document.getElementById("leah-thread-search")?.focus();
  return (
    <nav aria-label="LEAH" className="flex w-full shrink-0 flex-col gap-4 lg:sticky lg:top-4 lg:w-60 lg:self-start">
      <div className="space-y-0.5">
        <button type="button" className={item} onClick={list.onNew}><Plus className="h-4 w-4" />Bisedë e re</button>
        <button type="button" className={item} onClick={focusSearch}><Search className="h-4 w-4" />Kërko</button>
        <button type="button" className={item} onClick={onOpenPanel}><Layers className="h-4 w-4" />Rezultate</button>
        <Link to="/automations" className={item}><Clock className="h-4 w-4" />Të planifikuara</Link>
        <Link to="/leah/plugins" className={item}><Plug className="h-4 w-4" />Shtesa</Link>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={item}><MoreHorizontal className="h-4 w-4" />Më shumë</button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuItem onClick={() => onMode("image")}><ImageIcon className="mr-2 h-4 w-4" />Krijo imazh</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onMode("video")}><Video className="mr-2 h-4 w-4" />Krijo video</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onMode("voice")}><AudioLines className="mr-2 h-4 w-4" />Krijo zë</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild><Link to="/media-studio">Media Studio</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/deep-analytics">Hulumtim i thellë</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/knowledge-base">Baza e njohurive</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/connections">Lidhje (Canva dhe të tjera)</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/leah/providers">Lidh një AI me çelësin tënd</Link></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <LeahThreadList {...list} compact />
    </nav>
  );
}
