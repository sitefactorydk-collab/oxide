import { AlertTriangle, Blocks, ListFilter, Search } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import type { PluginEntry, RegistryUpdate } from "@/bindings";
import { PageHeader } from "@/components/PageHeader";
import {
  MenuCheckboxItem,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/Menu";
import { useFileDrop } from "@/features/composer/useFileDrop";
import { useSkills } from "@/features/extensions/queries";
import { SkillDialog } from "@/features/extensions/SkillsSection";
import { useSkillFocus } from "@/features/extensions/store";
import { skillSlug } from "@/features/tools/toolView";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useAddFlows, type AddFlows } from "./addFlows";
import { useRegistryUpdates } from "./catalogue/queries";
import { AddMenu, DropHint } from "./AddMenu";
import {
  applyFilter,
  groupParts,
  isUnfiltered,
  needsAttention,
  readFilter,
  SOURCES,
  writeFilter,
  type PluginChip,
  type PluginFilter,
  type PluginState,
} from "./filter";
import { PluginPanel } from "./PluginPanel";
import { PluginRow } from "./PluginRow";
import { usePluginRefresh, usePlugins } from "./queries";

const CHIPS: Array<{ id: PluginChip; label: string }> = [
  { id: "all", label: "All" },
  { id: "connectors", label: "Connectors" },
  { id: "skills", label: "Skills" },
];

const STATES: Array<{ id: PluginState; label: string }> = [
  { id: "any", label: "Any" },
  { id: "on", label: "On" },
  { id: "off", label: "Off" },
  { id: "attention", label: "Needs attention" },
];

/** Plugins: everything models can use (connectors, extensions, skills, built-in tools). */
export function PluginsPage() {
  usePluginRefresh();
  const { data: list, isPending, error } = usePlugins();
  const [params, setParams] = useSearchParams();
  const filter = readFilter(params);
  const setFilter = (patch: Partial<PluginFilter>) =>
    setParams(writeFilter({ ...filter, ...patch }), { replace: true });
  const [selected, setSelected] = useState<string | null>(null);
  const flows = useAddFlows();
  const { addPaths } = flows;
  const dragging = useFileDrop(
    useMemo(
      () => ({
        onPaths: addPaths,
        // Browser files have no path; their names stand in (the browser preview and tests).
        onFiles: (files: File[]) => addPaths(files.map((f) => f.name)),
      }),
      [addPaths],
    ),
  );

  const shown = applyFilter(list, filter);
  const attention = shown.filter(needsAttention);
  const rest = shown.filter((e) => !needsAttention(e));
  const current = list.find((e) => e.id === selected) ?? null;
  // Connectors added from the MCP Registry: is there a newer version? (Cached for a day.)
  const fromRegistry = list.some((e) => e.registry !== null);
  const { data: updateList } = useRegistryUpdates(fromRegistry);
  const updates = useMemo(
    () => new Map((updateList ?? []).map((u) => [u.server, u])),
    [updateList],
  );
  const toggle = (id: string) => setSelected((s) => (s === id ? null : id));
  const bundleNames = useMemo(
    () => new Map(list.filter((e) => e.kind === "bundle").map((e) => [e.id, e.name])),
    [list],
  );

  return (
    <div className="relative flex min-h-0 flex-1">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-page px-6 py-10">
          <PageHeader title="Plugins" action={<AddMenu flows={flows} />} />
          <p className="-mt-3 mb-5 text-base text-fg-muted">
            Everything your models can use: connectors (MCP servers), desktop extensions, plugin
            bundles, skills and the tools that come with Oxide. Each one can be switched off here.
          </p>

          <div className="mb-4 flex flex-wrap items-center gap-2">
            <label className="relative min-w-[220px] flex-1">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle"
              />
              <input
                type="search"
                aria-label="Search plugins"
                value={filter.query}
                onChange={(e) => setFilter({ query: e.target.value })}
                placeholder="Search by name, description or tool"
                className="h-10 w-full rounded-xl border border-line bg-raised pl-9 pr-3.5 text-md text-fg outline-none transition-colors focus:border-line-strong"
              />
            </label>
            <div role="group" aria-label="Show" className="flex gap-1">
              {CHIPS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={filter.chip === c.id}
                  onClick={() => setFilter({ chip: c.id })}
                  className={cn(
                    "h-9 rounded-full border px-3.5 text-base transition-colors",
                    filter.chip === c.id
                      ? "border-fg bg-fg text-app"
                      : "border-line text-fg-muted hover:bg-hover hover:text-fg",
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <FilterMenu filter={filter} onChange={setFilter} />
          </div>

          {error ? (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-base text-fg">
              The list couldn’t be read: {errorMessage(error)}
            </p>
          ) : isPending ? (
            <p className="text-fg-muted">Loading…</p>
          ) : shown.length === 0 ? (
            <EmptyState
              filter={filter}
              hasSkills={list.some((e) => e.kind === "skill")}
              flows={flows}
            />
          ) : (
            <>
              {attention.length > 0 && (
                <section aria-labelledby="plugins-attention" className="mb-6">
                  <h2
                    id="plugins-attention"
                    className="mb-2 flex items-center gap-2 text-md font-medium text-fg"
                  >
                    <AlertTriangle aria-hidden className="size-4 text-danger" />
                    Needs attention
                  </h2>
                  <PluginList
                    label="Needs attention"
                    entries={attention}
                    bundleNames={bundleNames}
                    selected={selected}
                    onOpen={toggle}
                    updates={updates}
                    attention
                  />
                </section>
              )}
              {filter.chip !== "skills" &&
                isUnfiltered({ ...filter, chip: "all" }) &&
                !list.some((e) => e.kind === "connector" || e.kind === "extension") && (
                  <NoConnectorsHint flows={flows} />
                )}
              {rest.length > 0 && (
                <section aria-labelledby="plugins-yours">
                  <h2 id="plugins-yours" className="mb-2 text-md font-medium text-fg">
                    Your plugins
                  </h2>
                  <PluginList
                    label="Your plugins"
                    entries={rest}
                    bundleNames={bundleNames}
                    selected={selected}
                    onOpen={toggle}
                    updates={updates}
                  />
                </section>
              )}
            </>
          )}
          <p className="mt-6 text-sm text-fg-subtle">
            Connectors are kept in <span className="font-mono">oxide_config.json</span> (the same{" "}
            <span className="font-mono">mcpServers</span> format as Claude desktop). Local servers
            and extensions run on your computer with your permissions: add only ones you trust. Drop
            a .mcpb, a plugin .zip (Claude Code’s format), a .skill or a skill folder on this page
            to add it.
          </p>
        </div>
      </div>
      {current && <PluginPanel entry={current} onClose={() => setSelected(null)} />}
      {dragging && <DropHint />}
      {flows.dialogs}
      <FocusedSkill />
    </div>
  );
}

function PluginList({
  label,
  entries,
  bundleNames,
  selected,
  onOpen,
  updates,
  attention,
}: {
  label: string;
  entries: PluginEntry[];
  /** Bundle names by entry id, for parts shown away from their bundle. */
  bundleNames: ReadonlyMap<string, string>;
  selected: string | null;
  onOpen: (id: string) => void;
  updates: ReadonlyMap<string, RegistryUpdate>;
  attention?: boolean;
}) {
  return (
    <ul
      aria-label={label}
      className={cn(
        "flex flex-col divide-y divide-line overflow-hidden rounded-xl border bg-raised",
        attention ? "border-danger/40" : "border-line",
      )}
    >
      {groupParts(entries).map(({ entry: e, parts }) => (
        <Fragment key={e.id}>
          <PluginRow
            entry={e}
            selected={selected === e.id}
            attention={attention}
            update={e.kind === "connector" ? updates.get(e.name) : undefined}
            partOf={e.bundle ? bundleNames.get(e.bundle) : undefined}
            onOpen={() => onOpen(e.id)}
          />
          {parts.map((p) => (
            <PluginRow
              key={p.id}
              entry={p}
              nested
              selected={selected === p.id}
              attention={attention}
              update={p.kind === "connector" ? updates.get(p.name) : undefined}
              onOpen={() => onOpen(p.id)}
            />
          ))}
        </Fragment>
      ))}
    </ul>
  );
}

function FilterMenu({
  filter,
  onChange,
}: {
  filter: PluginFilter;
  onChange: (patch: Partial<PluginFilter>) => void;
}) {
  const active = filter.state !== "any" || filter.sources.length > 0;
  return (
    <MenuRoot>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label="Filter"
          className={cn(
            "inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-base transition-colors [&_svg]:size-4",
            active ? "border-accent text-accent" : "border-line text-fg-muted hover:bg-hover",
          )}
        >
          <ListFilter />
          Filter
        </button>
      </MenuTrigger>
      <MenuContent align="end">
        <MenuLabel>State</MenuLabel>
        <MenuRadioGroup
          value={filter.state}
          onValueChange={(v) => onChange({ state: v as PluginState })}
        >
          {STATES.map((s) => (
            <MenuRadioItem key={s.id} value={s.id} onSelect={(e) => e.preventDefault()}>
              {s.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuLabel>Kind</MenuLabel>
        {SOURCES.map((s) => (
          <MenuCheckboxItem
            key={s.id}
            checked={filter.sources.includes(s.id)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(on) =>
              onChange({
                sources: on ? [...filter.sources, s.id] : filter.sources.filter((x) => x !== s.id),
              })
            }
          >
            {s.label}
          </MenuCheckboxItem>
        ))}
      </MenuContent>
    </MenuRoot>
  );
}

function EmptyState({
  filter,
  hasSkills,
  flows,
}: {
  filter: PluginFilter;
  hasSkills: boolean;
  flows: AddFlows;
}) {
  const box = "rounded-xl border border-dashed border-line-strong p-8 text-center";
  const link = "text-accent hover:underline";
  if (filter.chip === "skills" && !hasSkills && isUnfiltered({ ...filter, chip: "all" })) {
    return (
      <div className={box}>
        <Blocks aria-hidden className="mx-auto mb-3 size-6 text-fg-subtle" />
        <p className="text-md text-fg">No skills yet.</p>
        <p className="mx-auto mt-1 max-w-lg text-base text-fg-muted">
          A skill is a folder with a SKILL.md: a name, a description of when to use it, then
          instructions. Models see the name and description and read the rest when a task calls for
          it.
        </p>
        <p className="mt-3 text-base">
          <button type="button" className={link} onClick={flows.writeSkill}>
            Write one
          </button>
          {", "}
          <button type="button" className={link} onClick={flows.createWithOxide}>
            ask Oxide to write one
          </button>
          {", or "}
          <button type="button" className={link} onClick={flows.upload}>
            add a .skill or .zip
          </button>
          .
        </p>
      </div>
    );
  }
  return (
    <div className={box}>
      <p className="text-md text-fg">
        {filter.query.trim() ? `Nothing matches “${filter.query.trim()}”.` : "Nothing to show."}
      </p>
      <p className="mt-1 text-base text-fg-muted">Try another search or clear the filters.</p>
    </div>
  );
}

/** No connectors of the user's own yet (the built-in tools are always listed). */
function NoConnectorsHint({ flows }: { flows: AddFlows }) {
  const link = "text-accent hover:underline";
  return (
    <div className="mb-6 rounded-xl border border-dashed border-line-strong px-5 py-4 text-base text-fg-muted">
      <p className="text-md text-fg">No connectors of your own yet.</p>
      <p className="mt-1">
        Connectors are MCP servers: programs on your computer or services on the web that give
        models tools, like reading a database or a calendar.{" "}
        <button type="button" className={link} onClick={flows.browse}>
          Browse ready-made ones
        </button>
        {", "}
        <button type="button" className={link} onClick={flows.addConnector}>
          add your own
        </button>
        {", "}
        <button type="button" className={link} onClick={flows.upload}>
          install a .mcpb extension
        </button>
        {", "}
        <button type="button" className={link} onClick={flows.marketplaces}>
          get plugins from a marketplace
        </button>
        {", or "}
        <button type="button" className={link} onClick={flows.importClaude}>
          import from Claude desktop
        </button>
        .
      </p>
    </div>
  );
}

/** A skill a chat just saved ("Open … in Plugins"): opened for viewing and editing. */
function FocusedSkill() {
  const { data: skills } = useSkills();
  const wanted = useSkillFocus((s) => s.folder);
  const clear = useSkillFocus((s) => s.clear);
  useEffect(() => clear, [clear]);
  if (wanted === null) return null;
  const skill = skills.find(
    (s) =>
      s.folder === wanted ||
      s.name.toLowerCase() === wanted.toLowerCase() ||
      skillSlug(s.name) === skillSlug(wanted),
  );
  return skill ? <SkillDialog folder={skill.folder} onClose={clear} /> : null;
}
