import { FolderPlus, FolderUp, NotebookPen, Upload } from "lucide-react";
import { useRef, type ReactElement } from "react";
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from "@/components/ui/Menu";
import type { ContextAdd } from "./useContextAdd";

const item = "!min-h-7 !py-1";

/** The Add menu of the Context row and of its window; `children` is the button. */
export function ContextAddMenu({ add, children }: { add: ContextAdd; children: ReactElement }) {
  // The text dialog opens once the menu is gone and its button has the focus again, so the
  // cursor lands in the dialog, and goes back to the button when it closes.
  const writeNext = useRef(false);
  return (
    <MenuRoot>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent
        align="end"
        className="!min-w-[200px]"
        onCloseAutoFocus={() => {
          if (!writeNext.current) return;
          writeNext.current = false;
          add.writeText();
        }}
      >
        <MenuItem className={item} onSelect={add.upload}>
          <Upload />
          Upload files
        </MenuItem>
        <MenuItem className={item} onSelect={add.uploadFolder}>
          <FolderUp />
          Upload folder
        </MenuItem>
        <MenuItem
          className={item}
          onSelect={() => {
            writeNext.current = true;
          }}
        >
          <NotebookPen />
          Add text content
        </MenuItem>
        {add.linkFolder && (
          <>
            <MenuSeparator />
            <MenuItem className={item} onSelect={add.linkFolder}>
              <FolderPlus />
              Link local folder
            </MenuItem>
          </>
        )}
      </MenuContent>
    </MenuRoot>
  );
}
