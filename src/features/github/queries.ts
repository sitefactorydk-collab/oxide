import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  commands,
  type GitHubNewRepo,
  type GitHubPushRequest,
  type GitHubStatus,
} from "@/bindings";
import { appKeys } from "@/features/apps/queries";
import { builderKeys } from "@/features/builder/queries";
import { unwrap } from "@/lib/api";

export const githubKeys = {
  all: ["github"] as const,
  accounts: () => [...githubKeys.all, "accounts"] as const,
  /** Everything about one app (its status with and without asking GitHub, diffs). */
  app: (appId: string) => [...githubKeys.all, "app", appId] as const,
  status: (appId: string, refresh: boolean) =>
    [...githubKeys.app(appId), "status", refresh ? "remote" : "local"] as const,
  diff: (appId: string, path: string) => [...githubKeys.app(appId), "diff", path] as const,
  /** The folders of projects, and their repositories. */
  projects: () => [...githubKeys.all, "project"] as const,
  project: (projectId: string) => [...githubKeys.projects(), projectId] as const,
  owners: (account: string) => [...githubKeys.all, "owners", account] as const,
  repos: (account: string, query: string) => [...githubKeys.all, "repos", account, query] as const,
  branches: (account: string, owner: string, repo: string) =>
    [...githubKeys.all, "branches", account, owner, repo] as const,
};

/** What a game of Creative Studio is called where an app's id is expected. */
export const githubIdOfGame = (gameId: string) => `game:${gameId}`;

/** A project's linked folders, and how each one goes to GitHub. */
export function useProjectGitHub(projectId: string) {
  return useQuery({
    queryKey: githubKeys.project(projectId),
    queryFn: () => unwrap(commands.projectGithub(projectId)),
    refetchOnMount: "always",
  });
}

export function useGitHubAccounts() {
  return useQuery({
    queryKey: githubKeys.accounts(),
    queryFn: () => unwrap(commands.githubAccounts()),
  });
}

/**
 * The app's sync status. `refresh` asks GitHub (the panel); without it only the app's own
 * changes are listed (the builder's dot), with no network.
 */
export function useGitHubStatus(
  appId: string,
  refresh: boolean,
  enabled = true,
  staleTime = refresh ? 0 : 30_000,
) {
  return useQuery({
    queryKey: githubKeys.status(appId, refresh),
    queryFn: () => unwrap(commands.githubStatus(appId, refresh)),
    enabled: enabled && appId !== "",
    staleTime,
    retry: false,
  });
}

export function useOwners(account: string) {
  return useQuery({
    queryKey: githubKeys.owners(account),
    queryFn: () => unwrap(commands.githubOwners(account)),
    enabled: account !== "",
    retry: false,
  });
}

export function useRepos(account: string, query: string) {
  return useQuery({
    queryKey: githubKeys.repos(account, query),
    queryFn: () => unwrap(commands.githubRepos(account, query)),
    enabled: account !== "",
    retry: false,
  });
}

export function useBranches(account: string, owner: string, repo: string) {
  return useQuery({
    queryKey: githubKeys.branches(account, owner, repo),
    queryFn: () => unwrap(commands.githubBranches(account, owner, repo)),
    enabled: owner !== "" && repo !== "",
    retry: false,
  });
}

export function useFileDiff(appId: string, path: string) {
  return useQuery({
    queryKey: githubKeys.diff(appId, path),
    queryFn: () => unwrap(commands.githubFileDiff(appId, path)),
    staleTime: 0,
    retry: false,
  });
}

/** Puts a status the backend returned into the cache, and drops the app's stale diffs. */
export function setStatus(qc: QueryClient, appId: string, status: GitHubStatus) {
  qc.setQueryData(githubKeys.status(appId, true), status);
  void qc.invalidateQueries({ queryKey: githubKeys.status(appId, false) });
  void qc.invalidateQueries({ queryKey: githubKeys.projects() });
  qc.removeQueries({ queryKey: [...githubKeys.app(appId), "diff"] });
}

export function useSignInToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => unwrap(commands.githubSignInToken(token)),
    onSuccess: () => qc.invalidateQueries({ queryKey: githubKeys.all }),
  });
}

export function useSignOut() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (login: string) => unwrap(commands.githubSignOut(login)),
    onSuccess: () => qc.invalidateQueries({ queryKey: githubKeys.all }),
  });
}

export function useLinkNew(appId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (repo: GitHubNewRepo) => unwrap(commands.githubLinkNew(appId, repo)),
    onSuccess: (s) => setStatus(qc, appId, s),
  });
}

export function useLinkExisting(appId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { account: string; owner: string; repo: string; branch: string }) =>
      unwrap(commands.githubLinkExisting(appId, v.account, v.owner, v.repo, v.branch)),
    onSuccess: (s) => setStatus(qc, appId, s),
  });
}

export function useSetAccount(appId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (account: string) => unwrap(commands.githubSetAccount(appId, account)),
    onSuccess: (s) => setStatus(qc, appId, s),
  });
}

export function useUnlink(appId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(commands.githubUnlink(appId)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: githubKeys.projects() });
      return qc.invalidateQueries({ queryKey: githubKeys.app(appId) });
    },
  });
}

export function usePush(appId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (request: GitHubPushRequest) => unwrap(commands.githubPush(appId, request)),
    onSuccess: (out) => setStatus(qc, appId, out.status),
    // A refused push (GitHub moved) is shown with the status it found.
    onError: () => qc.invalidateQueries({ queryKey: githubKeys.status(appId, true) }),
  });
}

/** Takes the last pull into a project's folder back. */
export function useUndoPull(appId: string, onPulled?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(commands.githubUndoPull(appId)),
    onSuccess: (out) => setStatus(qc, appId, out.status),
    onSettled: onPulled,
  });
}

/** `onPulled`: files here may have changed, also when only some of them could be written. */
export function usePull(appId: string, onPulled?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(commands.githubPull(appId)),
    onSuccess: (out) => {
      setStatus(qc, appId, out.status);
      void qc.invalidateQueries({ queryKey: builderKeys.draft(appId) });
      void qc.invalidateQueries({ queryKey: builderKeys.checkpoints(appId) });
      void qc.invalidateQueries({ queryKey: appKeys.bundle(appId) });
      void qc.invalidateQueries({ queryKey: appKeys.list() });
    },
    onSettled: () => onPulled?.(),
  });
}

export function useGitHubImport() {
  return useMutation({ mutationFn: (repo: string) => unwrap(commands.githubImport(repo)) });
}
