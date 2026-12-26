import { FolderPlus, NotebookPen, Upload } from "lucide-react";
import type { ReactElement } from "react";
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from "@/components/ui/Menu";
import type { ContextAdd } from "./useContextAdd";

const item = "!min-h-7 !py-1";

/** The Add menu of the Context row and of its window; `children` is the button. */
export function ContextAddMenu({ add, children }: { add: ContextAdd; children: ReactElement }) {
  return (
    <MenuRoot>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent align="end" className="!min-w-[200px]">
        <MenuItem className={item} onSelect={add.upload}>
          <Upload />
          Upload files
        </MenuItem>
        <MenuItem className={item} onSelect={add.writeText}>
          <NotebookPen />
          Add text content
        </MenuItem>
        <MenuSeparator />
        <MenuItem className={item} onSelect={add.linkFolder}>
          <FolderPlus />
          Link local folder
        </MenuItem>
      </MenuContent>
    </MenuRoot>
  );
}
