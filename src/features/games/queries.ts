import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  commands,
  type BlenderStatus,
  type CreateGame,
  type Game,
  type GameAsset,
  type ImportGitHubGame,
  type NewGame,
  type SceneChange,
} from "@/bindings";
import { projectKeys } from "@/features/projects/queries";
import { workspaceKeys } from "@/features/workspace/queries";
import { errorMessage, unwrap } from "@/lib/api";
import { useDebounced } from "@/lib/useDebounced";

export const gameKeys = {
  all: ["games"] as const,
  list: () => [...gameKeys.all, "list"] as const,
  chats: (id: string) => [...gameKeys.all, "chats", id] as const,
  checkpoints: (id: string) => [...gameKeys.all, "checkpoints", id] as const,
  plan: (id: string, checkpoint: string) => [...gameKeys.all, "plan", id, checkpoint] as const,
  /** The file list and every file read for the Code view. */
  files: (id: string) => [...gameKeys.all, "files", id] as const,
  file: (id: string, path: string) => [...gameKeys.files(id), "text", path] as const,
  /** Under `files`: what changes a file makes these old too. */
  scenes: (id: string) => [...gameKeys.files(id), "scenes"] as const,
  assets: (id: string) => [...gameKeys.files(id), "assets"] as const,
  versions: (id: string, asset: string) => [...gameKeys.files(id), "versions", asset] as const,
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

function useShelfMutation<V>(run: (input: V) => Promise<Game>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: gameKeys.all }),
        // It may have made a project, or linked the folder to one.
        qc.invalidateQueries({ queryKey: projectKeys.all }),
        qc.invalidateQueries({ queryKey: workspaceKeys.all }),
      ]),
  });
}

export function useAddGame() {
  return useShelfMutation((input: NewGame) => unwrap(commands.addGame(input)));
}

/** Makes a game from a template. */
export function useCreateGame() {
  return useShelfMutation((input: CreateGame) => unwrap(commands.createGame(input)));
}

/** Reads a repository with a game in it, for the import dialog. */
export function useReadGitHubGame() {
  return useMutation({ mutationFn: (repo: string) => unwrap(commands.githubReadGame(repo)) });
}

/** Makes a game on the shelf of a repository that was read. */
export function useImportGitHubGame() {
  return useShelfMutation((input: ImportGitHubGame) => unwrap(commands.githubImportGame(input)));
}

/** Where a new game called `title` goes: the folder the user picks, or a new one in it. */
export function useNewGameFolder(title: string) {
  const [place, setPlace] = useState<string | null>(null);
  const name = useDebounced(title.trim(), 200);
  const folder = useQuery({
    queryKey: [...gameKeys.all, "new", place, name],
    queryFn: () => unwrap(commands.newGameFolder(place ?? "", name)),
    enabled: place !== null && name !== "",
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const problem = folder.error ? errorMessage(folder.error) : (folder.data?.problem ?? null);
  return {
    place,
    setPlace,
    folder: folder.data?.folder,
    problem,
    /** The name and the place are fine. */
    ready:
      title.trim() !== "" &&
      place !== null &&
      name === title.trim() &&
      folder.data !== undefined &&
      !problem,
  };
}

/** The ids of the game's chats. The chat list changing (a new chat, one moved) counts too. */
export function useGameChatIds(id: string) {
  return useQuery({
    queryKey: gameKeys.chats(id),
    queryFn: () => unwrap(commands.gameChats(id)),
    staleTime: 0,
  });
}

export function useGameCheckpoints(id: string) {
  return useQuery({
    queryKey: gameKeys.checkpoints(id),
    queryFn: () => unwrap(commands.gameCheckpoints(id)),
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

/** The game's scene files with what is in them and what is wrong. */
export function useGameScenes(id: string, enabled = true) {
  return useQuery({
    queryKey: gameKeys.scenes(id),
    queryFn: () => unwrap(commands.gameScenes(id)),
    staleTime: 0,
    enabled,
  });
}

/**
 * Saves a change to a scene file. `onSaved` (which loads the game again) also runs when what
 * asked for the change is no longer on screen.
 */
export function useChangeScene(id: string, onSaved: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { path: string; change: SceneChange }) =>
      unwrap(commands.changeGameScene(id, v.path, v.change)),
    onSuccess: () => {
      onSaved();
      return qc.invalidateQueries({ queryKey: gameKeys.scenes(id) });
    },
  });
}

/** The models may be exported from Blender by hand: the folder is looked at while they show. */
const ASSETS_EVERY_MS = 4_000;

export function useGameAssets(id: string, shown: boolean) {
  return useQuery({
    queryKey: gameKeys.assets(id),
    queryFn: () => unwrap(commands.gameAssets(id)),
    staleTime: 0,
    enabled: shown,
    refetchInterval: shown ? ASSETS_EVERY_MS : false,
  });
}

export function useAssetVersions(id: string, asset: GameAsset | undefined) {
  return useQuery({
    queryKey: [...gameKeys.versions(id, asset?.path ?? ""), asset?.modifiedAt, asset?.size],
    queryFn: () => unwrap(commands.gameAssetVersions(id, asset?.path ?? "")),
    enabled: asset !== undefined,
    staleTime: 0,
  });
}

/** Turns a model's front to its back, in its file. */
export function useTurnModel(id: string, onChanged: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => unwrap(commands.turnGameModel(id, path)),
    onSuccess: () => {
      onChanged();
      return qc.invalidateQueries({ queryKey: gameKeys.assets(id) });
    },
  });
}

const BLENDER_EVERY_MS = 15_000;

/** Whether models can be made in Blender now. */
export function useBlender(shown: boolean) {
  return useQuery({
    queryKey: ["blender"],
    queryFn: () => unwrap(commands.blenderStatus()),
    staleTime: 0,
    enabled: shown,
    refetchInterval: shown ? BLENDER_EVERY_MS : false,
  });
}

/** Whether models can be made now (Blender that is busy will get to it). */
export const canMake = (s: BlenderStatus | undefined) =>
  s?.state === "ready" || s?.state === "busy";
