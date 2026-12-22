import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { commands, type Game, type GameFileText } from "@/bindings";
import type { CodeSource, SavedFile } from "@/features/builder/codeSource";
import { errorMessage, unwrap } from "@/lib/api";
import { gameKeys } from "./queries";

const NO_PATHS: string[] = [];

/** The files of a game for the Code view (`null` until they are listed). */
export function useGameSource(
  game: Game,
  changed: () => Promise<void>,
): { source: CodeSource | null; error: Error | null } {
  const { id, entry } = game;
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: [...gameKeys.files(id), "list"],
    queryFn: () => unwrap(commands.listGameFiles(id)),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const paths = useMemo(() => list.data?.files.map((f) => f.path), [list.data]);
  // Files are read as they are shown; those shown before stay up to date.
  const [shown, setShown] = useState<string[]>([]);
  const onShow = useCallback(
    (path: string) => setShown((all) => (all.includes(path) ? all : [...all, path])),
    [],
  );
  const wanted = useMemo(
    () => (paths ? shown.filter((p) => paths.includes(p)) : NO_PATHS),
    [paths, shown],
  );
  const texts = useQueries({
    queries: wanted.map((path) => ({
      queryKey: gameKeys.file(id, path),
      queryFn: () => unwrap(commands.readGameFile(id, path)),
      staleTime: 0,
      refetchOnMount: "always" as const,
    })),
    combine: (results) =>
      results.map((r): SavedFile => {
        if (r.data) {
          return r.data.text === null
            ? { problem: r.data.problem ?? "This file can't be shown." }
            : { text: r.data.text };
        }
        return r.error ? { problem: errorMessage(r.error) } : "loading";
      }),
  });

  const source = useMemo<CodeSource | null>(() => {
    if (!paths) return null;
    const first = ["src/main.js", "main.js", entry].find((p) => paths.includes(p));
    return {
      paths,
      entry: first ?? paths[0] ?? "",
      isFixed: (p) => p === entry,
      read: (p) => {
        if (!paths.includes(p)) return undefined;
        const i = wanted.indexOf(p);
        return i < 0 ? "loading" : (texts[i] ?? "loading");
      },
      onShow,
      save: async (path, content, base) => {
        await unwrap(commands.saveGameFile(id, path, content, base));
        qc.setQueryData<GameFileText>(gameKeys.file(id, path), { text: content, problem: null });
        await changed();
      },
      remove: async (path) => {
        await unwrap(commands.deleteGameFile(id, path));
        await changed();
      },
      rename: async (from, to) => {
        await unwrap(commands.renameGameFile(id, from, to));
        await changed();
      },
      // Libraries and assets are rarely what the user came for.
      startsClosed: (folder) => /^(lib|libs|vendor|assets|dist|\.[^/]+)\//.test(folder),
      newFile: paths.some((p) => p.startsWith("src/")) ? "src/" : "",
      note: list.data?.more
        ? "There are more files than Oxide lists here."
        : "Deleted files go to the folder's _to_delete.",
    };
  }, [paths, wanted, texts, entry, id, qc, changed, onShow, list.data?.more]);
  return { source, error: list.error };
}
