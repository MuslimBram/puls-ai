import { type ComponentProps } from "react";
import { Clock, Plug, Plus, Search } from "lucide-react";
import { LeahThreadList } from "@/components/leah/LeahThreadList";
import { useTr } from "@/lib/uiSq";
import { openPanelPage } from "@/lib/layoutPanels";

type ThreadListProps = Omit<ComponentProps<typeof LeahThreadList>, "compact">;

type Props = ThreadListProps;

const item = "flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-sm text-foreground hover:bg-muted";

/** The left side of LEAH: quick actions, then the list of conversations (newest first). Each action lives in one place only. */
export function LeahSidebar(list: Props) {
  const tr = useTr();
  const focusSearch = () => document.getElementById("leah-thread-search")?.focus();
  return (
    <nav aria-label="LEAH" className="flex w-full shrink-0 flex-col gap-4 lg:w-60 lg:overflow-y-auto">
      <div className="space-y-0.5">
        <button type="button" className={item} onClick={list.onNew}><Plus className="h-4 w-4" />{tr("New conversation")}</button>
        <button type="button" className={item} onClick={focusSearch}><Search className="h-4 w-4" />{tr("Search")}</button>
        <button type="button" className={item} onClick={() => openPanelPage("/automations")}><Clock className="h-4 w-4" />{tr("Scheduled")}</button>
        <button type="button" className={item} onClick={() => openPanelPage("/leah/plugins")}><Plug className="h-4 w-4" />{tr("Plugins")}</button>
      </div>
      <LeahThreadList {...list} compact />
    </nav>
  );
}
