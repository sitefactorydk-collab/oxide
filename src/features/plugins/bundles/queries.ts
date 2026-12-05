import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { commands, type BundleInstall, type InstalledBundle, type Marketplace } from "@/bindings";
import { extensionKeys } from "@/features/extensions/queries";
import { mcpKeys } from "@/features/mcp/queries";
import { unwrap } from "@/lib/api";
import { pluginKeys } from "../keys";

/** Plugin bundles and marketplaces (Phase 28c). */
export const bundleKeys = {
  marketplaces: ["bundles", "marketplaces"] as const,
  installed: ["bundles", "installed"] as const,
};

const NO_MARKETS: Marketplace[] = [];
const NO_BUNDLES: InstalledBundle[] = [];

export function useMarketplaces() {
  const q = useQuery({
    queryKey: bundleKeys.marketplaces,
    queryFn: () => unwrap(commands.listMarketplaces()),
  });
  return { ...q, data: q.data ?? NO_MARKETS };
}

export function useBundles() {
  const q = useQuery({
    queryKey: bundleKeys.installed,
    queryFn: () => unwrap(commands.listBundles()),
  });
  return { ...q, data: q.data ?? NO_BUNDLES };
}

/** After a change: bundles, marketplaces, and the parts they put in the other lists. */
export function useRefreshBundles() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: bundleKeys.marketplaces }),
      qc.invalidateQueries({ queryKey: bundleKeys.installed }),
      qc.invalidateQueries({ queryKey: pluginKeys.list }),
      qc.invalidateQueries({ queryKey: mcpKeys.servers }),
      qc.invalidateQueries({ queryKey: extensionKeys.skills }),
    ]);
}

export function useAddMarketplace() {
  const refresh = useRefreshBundles();
  return useMutation({
    mutationFn: (source: string) => unwrap(commands.addMarketplace(source)),
    onSettled: refresh,
  });
}

export function useRefreshMarketplace() {
  const refresh = useRefreshBundles();
  return useMutation({
    mutationFn: (name: string) => unwrap(commands.refreshMarketplace(name)),
    onSettled: refresh,
  });
}

export function useRemoveMarketplace() {
  const refresh = useRefreshBundles();
  return useMutation({
    mutationFn: (name: string) => unwrap(commands.removeMarketplace(name)),
    onSettled: refresh,
  });
}

export function useInstallBundle() {
  const refresh = useRefreshBundles();
  return useMutation({
    mutationFn: (install: BundleInstall) => unwrap(commands.installBundle(install)),
    onSettled: refresh,
  });
}

/** Drops a preview the user closed (its download is deleted). */
export function discardBundle(stagingId: string): void {
  void commands.discardBundle(stagingId);
}
