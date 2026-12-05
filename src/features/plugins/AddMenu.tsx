import {
  Download,
  FilePlus2,
  LayoutGrid,
  FolderPlus,
  MessageSquarePlus,
  Package,
  PenLine,
  Plug,
  Plus,
  Upload,
} from "lucide-react";
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from "@/components/ui/Menu";
import type { AddFlows } from "./addFlows";

/** The page's **Add** button and its menu. */
export function AddMenu({ flows }: { flows: AddFlows }) {
  return (
    <MenuRoot>
      <MenuTrigger asChild>
        <button
          type="button"
          disabled={flows.busy}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-fg px-3.5 text-base font-medium text-app transition-opacity hover:opacity-90 disabled:opacity-40 [&_svg]:size-4"
        >
          <Plus />
          Add
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="min-w-[260px]">
        <MenuItem onSelect={flows.browse}>
          <LayoutGrid />
          Browse connectors…
        </MenuItem>
        <MenuItem onSelect={flows.marketplaces}>
          <Package />
          Plugin marketplaces…
        </MenuItem>
        <MenuSeparator />
        <MenuItem onSelect={flows.upload}>
          <Upload />
          Upload a file…
        </MenuItem>
        <MenuItem onSelect={flows.addFolder}>
          <FolderPlus />
          Add a skill folder…
        </MenuItem>
        <MenuSeparator />
        <MenuItem onSelect={flows.addConnector}>
          <Plug />
          Custom connector…
        </MenuItem>
        <MenuItem onSelect={flows.importClaude}>
          <Download />
          Import from Claude desktop
        </MenuItem>
        <MenuSeparator />
        <MenuItem onSelect={flows.writeSkill}>
          <PenLine />
          Write a skill…
        </MenuItem>
        <MenuItem onSelect={flows.createWithOxide}>
          <MessageSquarePlus />
          Create a skill with Oxide
        </MenuItem>
      </MenuContent>
    </MenuRoot>
  );
}

/** Shown over the page while files are dragged over the window. */
export function DropHint() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-accent-soft/60"
    >
      <p className="flex items-center gap-2 rounded-xl bg-raised px-4 py-2.5 text-md text-fg shadow-sm">
        <FilePlus2 className="size-5 text-accent" />
        Drop a .mcpb, a plugin or skill .zip, or a skill folder to add it
      </p>
    </div>
  );
}
