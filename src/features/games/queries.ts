import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { commands, type Game, type NewGame } from "@/bindings";
import { projectKeys } from "@/features/projects/queries";
import { workspaceKeys } from "@/features/workspace/queries";
import { unwrap } from "@/lib/api";

export const gameKeys = {
  all: ["games"] as const,
  list: () => [...gameKeys.all, "list"] as const,
  picture: (id: string, at: number) => [...gameKeys.all, "picture", id, at] as const,
};

/** The shelf. Folders can disappear at any time, so it is read again whenever it is opened. */
export function useGames() {
  return useQuery({
    queryKey: gameKeys.list(),
    queryFn: () => unwrap(commands.listGames()),
    refetchOnMount: "always",
  });
}

/** The card's picture as a `data:` URL; a new capture has a new time and so a new key. */
export function useGamePicture(game: Game) {
  return useQuery({
    queryKey: gameKeys.picture(game.id, game.pictureAt ?? 0),
    queryFn: () => unwrap(commands.gamePicture(game.id)),
    enabled: game.pictureAt !== null,
  });
}

/** Picks a folder and looks into it; `null` when the picker was cancelled. */
export function usePickGameFolder() {
  return useMutation({
    mutationFn: async () => {
      const [path] = await unwrap(commands.pickPaths("folder", false));
      return path ? unwrap(commands.inspectGameFolder(path)) : null;
    },
  });
}

export function useAddGame() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: NewGame) => unwrap(commands.addGame(input)),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: gameKeys.all }),
        // It may have made a project, or linked the folder to one.
        qc.invalidateQueries({ queryKey: projectKeys.all }),
        qc.invalidateQueries({ queryKey: workspaceKeys.all }),
      ]),
  });
}

export function useRenameGame() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; title: string }) => unwrap(commands.renameGame(v.id, v.title)),
    onSuccess: () => qc.invalidateQueries({ queryKey: gameKeys.list() }),
  });
}

export function useRemoveGame() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.removeGame(id)),
    onSuccess: () => qc.invalidateQueries({ queryKey: gameKeys.all }),
  });
}

export function useOpenGameFolder() {
  return useMutation({ mutationFn: (id: string) => unwrap(commands.openGameFolder(id)) });
}

export function useOpenGameInBrowser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.openGameInBrowser(id)),
    onSuccess: () => qc.invalidateQueries({ queryKey: gameKeys.list() }),
  });
}
