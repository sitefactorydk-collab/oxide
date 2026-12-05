import {
  ArrowUpCircle,
  Check,
  ExternalLink,
  Package,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { commands, type BundlePreview, type Marketplace, type MarketplacePlugin } from "@/bindings";
import { Button, inputClass } from "@/features/mcp/ui";
import { ConfirmDialog, Modal } from "@/features/projects/ProjectDialogs";
import { errorMessage, unwrap } from "@/lib/api";
import { cn } from "@/lib/cn";
import { openExternal } from "@/lib/links";
import { toast } from "@/lib/toast";
import { tileOf } from "../labels";
import { BundleInstallDialog, type BundleDialogMode } from "./BundleInstallDialog";
import { matchesPlugin } from "./form";
import {
  discardBundle,
  useAddMarketplace,
  useMarketplaces,
  useRefreshMarketplace,
  useRemoveMarketplace,
} from "./queries";

/**
 * Plugin marketplaces (Claude Code's format): add one by its GitHub repository or the address
 * of its marketplace.json, browse what it lists, install, update, remove.
 */
export function MarketplacesDialog({ onClose }: { onClose: () => void }) {
  const { data: markets, isPending } = useMarketplaces();
  const add = useAddMarketplace();
  const [source, setSource] = useState("");
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ preview: BundlePreview; mode: BundleDialogMode } | null>(
    null,
  );
  const [loading, setLoading] = useState<string | null>(null);

  const submit = () => {
    const s = source.trim();
    if (!s) return;
    setProblem(null);
    add.mutate(s, {
      onSuccess: (m) => {
        setSource("");
        toast(`Added the marketplace “${m.name}” (${m.plugins.length} plugins).`);
      },
      onError: (e) => setProblem(errorMessage(e)),
    });
  };

  const open = (m: Marketplace, p: MarketplacePlugin) => {
    const key = `${p.name}@${m.name}`;
    setLoading(key);
    const update = p.installed !== null;
    const job = update
      ? unwrap(commands.previewBundleUpdate(key))
      : unwrap(commands.previewMarketplacePlugin(m.name, p.name));
    job
      .then((preview) => {
        if (update && preview.unchanged) {
          discardBundle(preview.stagingId);
          toast(`${p.displayName} is up to date.`);
          return;
        }
        setOpened({ preview, mode: update ? "update" : "install" });
      })
      .catch((e: unknown) => toast(errorMessage(e), "error"))
      .finally(() => setLoading(null));
  };

  return (
    <>
      <Modal
        open
        onOpenChange={(o) => !o && onClose()}
        title="Plugin marketplaces"
        description="Marketplaces list plugins in Claude Code’s format. Oxide installs their skills and MCP servers; it downloads over HTTPS and shows you what a plugin brings before anything is installed."
        wide
      >
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            aria-label="Marketplace to add"
            data-autofocus
            className={inputClass}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="owner/repo, or https://…/marketplace.json"
            spellCheck={false}
          />
          <Button type="submit" primary disabled={add.isPending || !source.trim()}>
            {add.isPending ? "Adding…" : "Add"}
          </Button>
        </form>
        {problem && (
          <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-base text-fg">
            {problem}
          </p>
        )}
        {markets.length > 0 && (
          <label className="relative mt-4 block">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle"
            />
            <input
              type="search"
              aria-label="Search plugins"
              className={cn(inputClass, "pl-9")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the marketplaces’ plugins"
            />
          </label>
        )}
        <div className="-mx-1 mt-4 min-h-0 flex-1 space-y-6 overflow-y-auto px-1">
          {isPending ? (
            <p className="text-fg-muted">Loading…</p>
          ) : markets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line-strong p-6 text-center text-base text-fg-muted">
              <Package aria-hidden className="mx-auto mb-2 size-6 text-fg-subtle" />
              <p className="text-md text-fg">No marketplaces yet.</p>
              <p className="mx-auto mt-1 max-w-lg">
                Add one by its GitHub repository (for example{" "}
                <span className="font-mono">owner/plugins</span>). Oxide doesn’t add any by itself:
                add only marketplaces you trust.
              </p>
            </div>
          ) : (
            markets.map((m) => (
              <MarketSection
                key={m.name}
                market={m}
                query={query}
                loading={loading}
                onOpen={(p) => open(m, p)}
              />
            ))
          )}
        </div>
        <div className="mt-5 flex justify-end">
          <Button onClick={onClose}>Done</Button>
        </div>
      </Modal>
      {opened && (
        <BundleInstallDialog
          preview={opened.preview}
          mode={opened.mode}
          onClose={() => setOpened(null)}
        />
      )}
    </>
  );
}

function MarketSection({
  market,
  query,
  loading,
  onOpen,
}: {
  market: Marketplace;
  query: string;
  loading: string | null;
  onOpen: (p: MarketplacePlugin) => void;
}) {
  const refresh = useRefreshMarketplace();
  const remove = useRemoveMarketplace();
  const [confirm, setConfirm] = useState(false);
  const shown = market.plugins.filter((p) => matchesPlugin(p, query));
  const installed = market.plugins.filter((p) => p.installed !== null).length;
  return (
    <section aria-label={`Marketplace ${market.name}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-md font-medium text-fg">{market.name}</h3>
          <p className="truncate text-sm text-fg-muted">
            {[market.owner && `by ${market.owner}`, market.source, market.description]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <Button
          label={`Open ${market.name} in your browser`}
          onClick={() => openExternal(market.url)}
        >
          <ExternalLink />
          Open
        </Button>
        <Button
          label={`Refresh ${market.name}`}
          disabled={refresh.isPending}
          onClick={() =>
            refresh.mutate(market.name, {
              onSuccess: () => toast(`Refreshed ${market.name}.`),
              onError: (e) => toast(errorMessage(e), "error"),
            })
          }
        >
          <RefreshCw className={cn(refresh.isPending && "animate-spin")} />
          Refresh
        </Button>
        <Button label={`Remove ${market.name}`} onClick={() => setConfirm(true)}>
          <Trash2 />
          Remove
        </Button>
      </div>
      {market.problem && (
        <p className="mb-2 rounded-lg bg-sunken px-3 py-2 text-sm text-fg-muted">
          Couldn’t refresh it: {market.problem}. This is the list from{" "}
          {new Date(market.fetchedAt).toLocaleString()}.
        </p>
      )}
      {shown.length === 0 ? (
        <p className="text-sm text-fg-muted">
          {query.trim() ? "No plugins here match." : "It lists no plugins."}
        </p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {shown.map((p) => (
            <PluginCard
              key={p.name}
              plugin={p}
              loading={loading === `${p.name}@${market.name}`}
              onOpen={() => onOpen(p)}
            />
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Remove ${market.name}?`}
        body={
          installed === 0
            ? "Nothing you installed comes from it."
            : installed === 1
              ? "The plugin you installed from it is removed too, with its skills and connectors."
              : `The ${installed} plugins you installed from it are removed too, with their skills and connectors.`
        }
        confirmLabel="Remove"
        onConfirm={() =>
          remove.mutate(market.name, {
            onSuccess: () => toast(`Removed ${market.name}.`),
            onError: (e) => toast(errorMessage(e), "error"),
          })
        }
      />
    </section>
  );
}

function PluginCard({
  plugin: p,
  loading,
  onOpen,
}: {
  plugin: MarketplacePlugin;
  loading: boolean;
  onOpen: () => void;
}) {
  const installed = p.installed !== null;
  return (
    <li
      aria-label={p.displayName}
      className="flex flex-col gap-2 rounded-xl border border-line bg-raised p-3"
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-lg text-base font-medium",
            tileOf(p.name),
          )}
        >
          {(p.displayName.trim()[0] ?? "?").toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-medium text-fg">{p.displayName}</p>
          <p className="truncate text-xs text-fg-subtle">
            {[p.version && `v${p.version}`, p.category, p.source].filter(Boolean).join(" · ")}
          </p>
        </div>
      </div>
      {p.description && <p className="line-clamp-2 text-sm text-fg-muted">{p.description}</p>}
      {!p.supported && p.whyNot && <p className="text-sm text-fg-subtle">{p.whyNot}</p>}
      <div className="mt-auto flex items-center justify-end gap-2">
        {!p.supported ? (
          <span className="text-sm text-fg-subtle">Not supported</span>
        ) : installed && !p.update ? (
          <>
            <span className="inline-flex items-center gap-1 text-sm text-fg-muted">
              <Check aria-hidden className="size-4 text-success" />
              Installed
            </span>
            <Button
              label={`Check ${p.displayName} for updates`}
              disabled={loading}
              onClick={onOpen}
            >
              {loading ? "Checking…" : "Check for updates"}
            </Button>
          </>
        ) : installed ? (
          <Button primary label={`Update ${p.displayName}`} disabled={loading} onClick={onOpen}>
            <ArrowUpCircle />
            {loading ? "Downloading…" : "Update"}
          </Button>
        ) : (
          <Button primary label={`Install ${p.displayName}`} disabled={loading} onClick={onOpen}>
            {loading ? "Downloading…" : "Install…"}
          </Button>
        )}
      </div>
    </li>
  );
}
