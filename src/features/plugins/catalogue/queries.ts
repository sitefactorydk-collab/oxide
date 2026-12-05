import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { commands, type CataloguePage, type RegistryAdd } from "@/bindings";
import { mcpKeys } from "@/features/mcp/queries";
import { unwrap } from "@/lib/api";
import { pluginKeys } from "../keys";

/** The registry refuses shorter searches. */
export const MIN_SEARCH = 3;

export const catalogueKeys = {
  all: ["catalogue"] as const,
  suggested: ["catalogue", "suggested"] as const,
  search: (q: string) => ["catalogue", "search", q] as const,
  updates: ["catalogue", "updates"] as const,
  connector: (name: string) => ["catalogue", "connector", name] as const,
  oauth: (name: string) => ["catalogue", "oauth", name] as const,
};

/** Oxide's suggested connectors (loaded when the catalogue opens). */
export function useSuggested(enabled: boolean) {
  return useQuery({
    queryKey: catalogueKeys.suggested,
    queryFn: () => unwrap(commands.catalogueSuggested(false)),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** Registry results, a page at a time; `query` "" lists everything. */
export function useRegistrySearch(query: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: catalogueKeys.search(query),
    queryFn: ({ pageParam }) => unwrap(commands.catalogueSearch(query, pageParam ?? null, false)),
    initialPageParam: null as string | null,
    getNextPageParam: (last: CataloguePage) => last.nextCursor,
    enabled: enabled && (query === "" || query.length >= MIN_SEARCH),
    staleTime: 5 * 60_000,
  });
}

/** Connectors whose registry server has a newer version. */
export function useRegistryUpdates(enabled: boolean) {
  return useQuery({
    queryKey: catalogueKeys.updates,
    queryFn: () => unwrap(commands.catalogueUpdates(false)),
    enabled,
    staleTime: 30 * 60_000,
  });
}

/** A connector from the registry: its reference and saved secrets (for the edit dialog). */
export function useRegistryConnector(server: string | null) {
  return useQuery({
    queryKey: catalogueKeys.connector(server ?? ""),
    queryFn: () => unwrap(commands.catalogueConnector(server ?? "")),
    enabled: server !== null,
  });
}

/** Asks the registry again (the catalogue's Refresh). */
export function useRefreshCatalogue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const page = await unwrap(commands.catalogueSuggested(true));
      qc.setQueryData(catalogueKeys.suggested, page);
      await unwrap(commands.catalogueUpdates(true)).then((u) =>
        qc.setQueryData(catalogueKeys.updates, u),
      );
      await qc.invalidateQueries({ queryKey: ["catalogue", "search"] });
    },
  });
}

export function usePlanConnector() {
  return useMutation({
    mutationFn: (add: RegistryAdd) => unwrap(commands.cataloguePlan(add)),
  });
}

export function useAddConnector() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (add: RegistryAdd) => unwrap(commands.catalogueAdd(add)),
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: catalogueKeys.all }),
        qc.invalidateQueries({ queryKey: pluginKeys.list }),
        qc.invalidateQueries({ queryKey: mcpKeys.servers }),
      ]),
  });
}

export function useOauthClient(server: string, enabled: boolean) {
  return useQuery({
    queryKey: catalogueKeys.oauth(server),
    queryFn: () => commands.mcpOauthClient(server),
    enabled,
  });
}

export function useSetOauthClient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { server: string; clientId: string; clientSecret: string }) =>
      unwrap(
        commands.mcpSetOauthClient(
          v.server,
          v.clientId.trim() || null,
          v.clientSecret.trim() || null,
        ),
      ),
    onSettled: (_d, _e, v) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: catalogueKeys.oauth(v.server) }),
        qc.invalidateQueries({ queryKey: pluginKeys.list }),
        qc.invalidateQueries({ queryKey: mcpKeys.servers }),
      ]),
  });
}
