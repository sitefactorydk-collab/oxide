import { FolderOpen } from "lucide-react";
import { commands } from "@/bindings";
import { errorMessage, unwrap } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { useNewGameFolder } from "./queries";

/** Picks where a new game goes, and shows the folder it would get. */
export function FolderChoice({ at }: { at: ReturnType<typeof useNewGameFolder> }) {
  const pick = () =>
    void unwrap(commands.pickPaths("folder", false))
      .then(([path]) => path && at.setPlace(path))
      .catch((e: unknown) => toast(errorMessage(e), "error"));
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-fg-muted">Folder</span>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={pick}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-sm text-fg hover:bg-hover"
        >
          <FolderOpen className="size-4" /> {at.place === null ? "Choose…" : "Change…"}
        </button>
        <p className="min-w-0 break-all text-sm text-fg-muted">
          {at.place === null
            ? "An empty folder, or one the game gets a new folder in."
            : (at.folder ?? at.place)}
        </p>
      </div>
      {at.problem && (
        <p role="alert" className="text-sm text-danger">
          {at.problem}
        </p>
      )}
    </div>
  );
}
