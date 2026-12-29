import {
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  LayoutTemplate,
  Pencil,
  Pin,
  PinOff,
  SquarePen,
  Trash2,
} from "lucide-react";
import type { Project } from "@/bindings";
import { MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { useProjectActions } from "./projectHooks";

/**
 * A project's menu items. The sidebar shows Unpin and Reorder, a Projects page card
 * Pin or Unpin, the project page's title bar Rename; all of them Edit details, Save as
 * template, Archive and Delete.
 */
export function ProjectMenuItems({
  project,
  showPin,
  onReorder,
  onRename,
  onEdit,
  onSaveTemplate,
  onDelete,
}: {
  project: Project;
  showPin?: boolean;
  onReorder?: () => void;
  onRename?: () => void;
  onEdit: () => void;
  onSaveTemplate: () => void;
  onDelete: () => void;
}) {
  const { pinned, togglePin, toggleArchive } = useProjectActions(project);
  return (
    <>
      {showPin && (
        <MenuItem onSelect={() => void togglePin()}>
          {pinned ? <PinOff /> : <Pin />}
          {pinned ? "Unpin" : "Pin"}
        </MenuItem>
      )}
      {onReorder && (
        <MenuItem onSelect={onReorder}>
          <ArrowUpDown />
          Reorder
        </MenuItem>
      )}
      {onRename && (
        <MenuItem onSelect={onRename}>
          <Pencil />
          Rename
        </MenuItem>
      )}
      <MenuItem onSelect={onEdit}>
        <SquarePen />
        Edit details
      </MenuItem>
      <MenuItem onSelect={onSaveTemplate}>
        <LayoutTemplate />
        Save as template…
      </MenuItem>
      <MenuSeparator />
      <MenuItem onSelect={toggleArchive}>
        {project.archived ? <ArchiveRestore /> : <Archive />}
        {project.archived ? "Unarchive" : "Archive"}
      </MenuItem>
      <MenuItem danger onSelect={onDelete}>
        <Trash2 />
        Delete
      </MenuItem>
    </>
  );
}
