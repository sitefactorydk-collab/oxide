import { useMemo } from "react";
import type { AppDraft } from "@/bindings";
import { useDeleteDraftFile, useRenameDraftFile, useSaveDraftFile } from "./queries";

/** What the Code view knows about a file's saved text. */
export type SavedFile = { text: string } | { problem: string } | "loading";

/**
 * Where the Code view (`CodePane`) gets its files and saves them: a Utility App's draft, or a
 * game's folder (`features/games/gameSource.ts`).
 */
export interface CodeSource {
  /** Every file, `/`-separated. */
  paths: string[];
  /** The file shown first. */
  entry: string;
  /** Files that can't be renamed or deleted. */
  isFixed: (path: string) => boolean;
  /** The saved text (`undefined`: there is no such file). */
  read: (path: string) => SavedFile | undefined;
  /** Called with the file shown, for sources that read files one at a time. */
  onShow?: (path: string) => void;
  /** Rejects when it can't be saved. `base`: the saved text it was edited from (`null`: new). */
  save: (path: string, content: string, base: string | null) => Promise<unknown>;
  remove: (path: string) => Promise<unknown>;
  rename: (from: string, to: string) => Promise<unknown>;
  /** Folders shown closed at first. */
  startsClosed?: (folder: string) => boolean;
  /** What a new file's name starts with. */
  newFile: string;
  /** A line under the tree. */
  note?: string;
}

const MANIFEST = "oxide-app.json";

/** A Utility App's draft; saving makes a checkpoint. */
export function useDraftSource(draft: AppDraft): CodeSource {
  const id = draft.app.manifest.id;
  const entry = draft.app.manifest.entry ?? "App.tsx";
  const { mutateAsync: save } = useSaveDraftFile(id);
  const { mutateAsync: remove } = useDeleteDraftFile(id);
  const { mutateAsync: rename } = useRenameDraftFile(id);
  return useMemo(() => {
    const files = new Map(draft.files.map((f) => [f.path, { text: f.content }] as const));
    return {
      paths: [...files.keys()],
      entry,
      isFixed: (p) => p === MANIFEST || p === entry,
      read: (p) => files.get(p),
      save: (path, content) => save({ path, content }),
      remove: (path) => remove(path),
      rename: (from, to) => rename({ from, to }),
      newFile: "components/",
    };
  }, [draft.files, entry, save, remove, rename]);
}
