import { CloudOff, RefreshCw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { CatalogueItem, CataloguePage } from "@/bindings";
import { Button } from "@/features/mcp/ui";
import { Modal } from "@/features/projects/ProjectDialogs";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { tileOf } from "../labels";
import { displayName, KIND_LABEL } from "./form";
import { MIN_SEARCH, useRefreshCatalogue, useRegistrySearch, useSuggested } from "./queries";
import { RegistryAddDialog } from "./RegistryAddDialog";

function ago(ms: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (minutes < 2) return "just now";
  if (minutes < 120) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hours ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function matches(item: CatalogueItem, q: string): boolean {
  const s = item.server;
  const hay = `${s.name} ${s.title ?? ""} ${s.description} ${item.suggested?.category ?? ""}`;
  return hay.toLowerCase().includes(q.toLowerCase());
}

/**
 * The connector catalogue: Oxide's suggested servers first, then the whole MCP Registry
 * (searched by name). Adding one opens its form and, for local servers, the command it runs.
 */
export function CatalogueDialog({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [browseAll, setBrowseAll] = useState(false);
  const [adding, setAdding] = useState<CatalogueItem | null>(null);
  const q = query.trim();
  const suggested = useSuggested(true);
  const registryQuery = q.length >= MIN_SEARCH ? q : "";
  const searching = q.length >= MIN_SEARCH || (browseAll && q === "");
  const results = useRegistrySearch(registryQuery, searching);
  const refresh = useRefreshCatalogue();

  const suggestedItems = useMemo(
    () => (suggested.data?.items ?? []).filter((i) => !q || matches(i, q)),
    [suggested.data, q],
  );
  const groups = useMemo(() => {
    const m = new Map<string, CatalogueItem[]>();
    for (const i of suggestedItems) {
      const c = i.suggested?.category ?? "Suggested";
      m.set(c, [...(m.get(c) ?? []), i]);
    }
    return [...m.entries()];
  }, [suggestedItems]);
  const suggestedNames = new Set(suggestedItems.map((i) => i.server.name));
  const pages: CataloguePage[] = results.data?.pages ?? [];
  const registryItems = pages
    .flatMap((p) => p.items)
    .filter((i) => !suggestedNames.has(i.server.name));
  const offlinePage = [suggested.data, ...pages].find((p) => p?.offline);

  return (
    <>
      <Modal
        open={adding === null}
        onOpenChange={(o) => !o && onClose()}
        title="Browse connectors"
        description="Ready-made MCP servers. Oxide fills in the configuration; you add the keys or sign in."
        wide
      >
        <div className="mb-3 flex items-center gap-2">
          <label className="relative flex-1">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle"
            />
            <input
              type="search"
              data-autofocus
              aria-label="Search connectors"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Oxide’s suggestions and the MCP Registry"
              className="h-10 w-full rounded-xl border border-line bg-raised pl-9 pr-3.5 text-md text-fg outline-none transition-colors focus:border-line-strong"
            />
          </label>
          <Button
            label="Refresh from the MCP Registry"
            disabled={refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            <RefreshCw className={cn(refresh.isPending && "animate-spin")} />
          </Button>
        </div>
        {offlinePage && (
          <p
            role="status"
            className="mb-3 flex items-center gap-2 rounded-lg bg-sunken px-3 py-2 text-base text-fg"
          >
            <CloudOff aria-hidden className="size-4 text-fg-muted" />
            The MCP Registry can’t be reached. Showing the copy saved{" "}
            {offlinePage.fetchedAt !== null ? ago(offlinePage.fetchedAt) : "earlier"}.
          </p>
        )}
        <div className="-mx-1 min-h-[240px] flex-1 overflow-y-auto px-1">
          {suggested.isPending ? (
            <p className="text-fg-muted">Loading the catalogue…</p>
          ) : suggested.error ? (
            <p role="alert" className="text-danger">
              {errorMessage(suggested.error)}
            </p>
          ) : (
            groups.map(([category, items]) => (
              <section key={category} aria-label={category} className="mb-4">
                <h3 className="mb-1.5 text-sm font-medium text-fg-muted">{category}</h3>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {items.map((i) => (
                    <Card key={i.server.name} item={i} onAdd={() => setAdding(i)} />
                  ))}
                </ul>
              </section>
            ))
          )}
          {suggested.data && suggested.data.missing.length > 0 && !q && (
            <p className="mb-4 text-sm text-fg-subtle">
              Not loaded (no saved copy): {suggested.data.missing.join(", ")}.
            </p>
          )}

          <section aria-label="From the MCP Registry" className="border-t border-line pt-3">
            <h3 className="mb-1 text-sm font-medium text-fg-muted">From the MCP Registry</h3>
            <p className="mb-2 text-sm text-fg-subtle">
              Anyone can publish to the registry, and Oxide hasn’t checked these. Add only servers
              you trust.
            </p>
            {q.length > 0 && q.length < MIN_SEARCH ? (
              <p className="text-base text-fg-muted">
                Type at least {MIN_SEARCH} characters to search the registry.
              </p>
            ) : !searching ? (
              <Button onClick={() => setBrowseAll(true)}>Browse the MCP Registry</Button>
            ) : results.isPending ? (
              <p className="text-fg-muted">Searching…</p>
            ) : results.error ? (
              <p role="alert" className="text-danger">
                {errorMessage(results.error)}
              </p>
            ) : registryItems.length === 0 && !results.hasNextPage ? (
              <p className="text-base text-fg-muted">
                {q
                  ? `Nothing else in the registry matches “${q}”.`
                  : "Nothing else in the registry."}
              </p>
            ) : (
              <>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {registryItems.map((i) => (
                    <Card key={i.server.name} item={i} onAdd={() => setAdding(i)} />
                  ))}
                </ul>
                {results.hasNextPage && (
                  <div className="mt-3 text-center">
                    <Button
                      disabled={results.isFetchingNextPage}
                      onClick={() => void results.fetchNextPage()}
                    >
                      {results.isFetchingNextPage ? "Loading…" : "Show more"}
                    </Button>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </Modal>
      {adding && (
        <RegistryAddDialog
          item={adding}
          onClose={(done) => {
            setAdding(null);
            if (done) onClose();
          }}
        />
      )}
    </>
  );
}

function Card({ item, onAdd }: { item: CatalogueItem; onAdd: () => void }) {
  const s = item.server;
  const name = displayName(s);
  const kinds = [...new Set(s.options.filter((o) => o.kind !== "unsupported").map((o) => o.kind))];
  const canAdd = kinds.length > 0;
  return (
    <li aria-label={name} className="flex gap-3 rounded-xl border border-line bg-raised p-3">
      <span
        aria-hidden
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-lg text-md font-medium",
          tileOf(name),
        )}
      >
        {(name.trim()[0] ?? "?").toUpperCase()}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-md font-medium text-fg">{name}</p>
        <p className="truncate font-mono text-xs text-fg-subtle" title={s.name}>
          {s.name}
        </p>
        <p className="mt-1 line-clamp-2 text-sm text-fg-muted">
          {item.suggested?.why ?? s.description}
        </p>
        <p className="mt-1.5 flex flex-wrap gap-1">
          {kinds.map((k) => (
            <span key={k} className="rounded-md bg-sunken px-1.5 py-0.5 text-xs text-fg-muted">
              {KIND_LABEL[k]}
            </span>
          ))}
          {s.status === "deprecated" && (
            <span className="rounded-md bg-danger-soft px-1.5 py-0.5 text-xs text-fg">
              Deprecated
            </span>
          )}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {item.addedAs.length > 0 && (
          <span className="text-xs text-fg-muted" title={item.addedAs.join(", ")}>
            Added
          </span>
        )}
        <Button label={`Add ${name}`} disabled={!canAdd} onClick={onAdd} className="h-8 px-3">
          {canAdd ? "Add" : "Not supported"}
        </Button>
      </div>
    </li>
  );
}
