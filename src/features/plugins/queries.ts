import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { commands, type PluginEntry } from "@/bindings";
import { extensionKeys } from "@/features/extensions/queries";
import { mcpKeys } from "@/features/mcp/queries";
import { settingsKeys } from "@/features/settings/queries";
import { unwrap } from "@/lib/api";
import { pluginKeys } from "./keys";

export { pluginKeys };

const NO_PLUGINS: PluginEntry[] = [];

/** Everything models can use, in one list (Phase 28). */
export function usePlugins() {
  const q = useQuery({
    queryKey: pluginKeys.list,
    queryFn: () => unwrap(commands.listPlugins()),
  });
  return { ...q, data: q.data ?? NO_PLUGINS };
}

/**
 * The parts the list is built from (query keys); when one of them changes, the list is
 * fetched again. Not server logs or tool progress, which change all the time.
 */
function isSource(key: readonly unknown[]): boolean {
  const [head, second] = key;
  if (head === "mcp") return second === "servers" || second === "lists";
  if (head === "chrome" || head === "computer") return second === "status";
  return head === "extensions" || head === "skills" || head === "settings";
}

/**
 * Keeps the list current: MCP status events, skill and extension changes and settings saves
 * all land in the query cache first, so a change there refreshes the list (batched).
 */
export function usePluginRefresh(): void {
  const qc = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = qc.getQueryCache().subscribe((event) => {
      if (event.type !== "updated") return;
      const action = event.action.type;
      if (action !== "success" && action !== "invalidate") return;
      if (!isSource(event.query.queryKey)) return;
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        void qc.invalidateQueries({ queryKey: pluginKeys.list });
      }, 50);
    });
    return () => {
      unsubscribe();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [qc]);
}

/** After a change: the list and the parts it was made from. */
function useRefreshAll() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: pluginKeys.list }),
      qc.invalidateQueries({ queryKey: mcpKeys.servers }),
      qc.invalidateQueries({ queryKey: extensionKeys.all }),
      qc.invalidateQueries({ queryKey: extensionKeys.skills }),
      qc.invalidateQueries({ queryKey: settingsKeys.app }),
    ]);
}

export function useSetPluginEnabled() {
  const refresh = useRefreshAll();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; enabled: boolean }) =>
      unwrap(commands.setPluginEnabled(v.id, v.enabled)),
    // The switch moves at once; the list catches up from the backend.
    onMutate: (v) => {
      qc.setQueryData<PluginEntry[]>(pluginKeys.list, (list) =>
        list?.map((e) => (e.id === v.id ? { ...e, enabled: v.enabled } : e)),
      );
    },
    onSettled: refresh,
  });
}

export function useRemovePlugin() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.removePlugin(id)),
    onSettled: refresh,
  });
}
