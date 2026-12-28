import { LayoutGrid, List, ListFilter, Plus, SunDim } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import type { ArtifactKind, ArtifactSummary } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import {
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import { KIND_LABELS, kindLine } from "@/features/artifacts/kinds";
import { useArtifacts, useDeleteArtifact } from "@/features/artifacts/queries";
import { useMcpServers } from "@/features/mcp/queries";
import { ConfirmDialog } from "@/features/projects/ProjectDialogs";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useUi, type ArtifactsSort } from "@/stores/ui";
import { ArtifactLine, DeleteButton } from "./ArtifactLine";
import { ArtifactThumb } from "./ArtifactThumb";
import { Empty, FilterMenu, NewMenu, Toolbar } from "./controls";
import { useDraftChat, useFilterParam } from "./hooks";
import { matchesArtifact, sortArtifacts, updatedText } from "./lists";
import { ATTENTION_PROMPT, MORE_ARTIFACTS, STUDIO_LINKS, TILES, TILE_CLASS } from "./make";
import { coverClass } from "./styles";
import { useOpenArtifact } from "./useOpenArtifact";

const TYPES: ReadonlyArray<readonly [ArtifactKind | "all", string]> = [
  ["all", "All types"],
  ["markdown", "Documents"],
  ["html", "Web pages"],
  ["react", "Apps"],
  ["mermaid", "Diagrams"],
  ["svg", "Images"],
  ["code", "Code"],
];

const SORTS: ReadonlyArray<readonly [ArtifactsSort, string]> = [
  ["updated", "Last updated"],
  ["created", "Date created"],
  ["name", "Name"],
];

/** What can be made, and every artifact across chats. Opening one goes to its chat. */
export function ArtifactsTab({ query }: { query: string }) {
  const { data, isPending, error } = useArtifacts();
  const [type, setType] = useFilterParam("type", TYPES, "all");
  const view = useUi((s) => s.libraryView);
  const sort = useUi((s) => s.artifactsSort);
  const [deleting, setDeleting] = useState<ArtifactSummary | null>(null);
  const remove = useDeleteArtifact();

  const all = useMemo(() => data ?? [], [data]);
  const list = useMemo(
    () =>
      sortArtifacts(
        all.filter(
          (r) => (type === "all" || r.artifact.kind === type) && matchesArtifact(r, query),
        ),
        sort,
      ),
    [all, type, query, sort],
  );
  // Looking for something: only what was found.
  const looking = query !== "" || type !== "all";

  return (
    <>
      <Toolbar>
        <FilterMenu
          label="Type"
          value={type}
          options={TYPES}
          onChange={setType}
          showsLabelFor="all"
        />
        <ViewSwitch />
        <SortMenu />
        <NewMenu>
          <MakeItems tiles />
        </NewMenu>
      </Toolbar>
      {!looking && <MakeSomething />}
      {error && (
        <p role="alert" className="text-danger">
          Couldn’t load artifacts: {errorMessage(error)}
        </p>
      )}
      {remove.error && (
        <p role="alert" className="mb-3 text-danger">
          {errorMessage(remove.error)}
        </p>
      )}
      {!isPending && !error && list.length === 0 && (
        <Empty>
          {looking
            ? "No artifacts match."
            : "No artifacts yet. Pick a tile above, or ask for one in any chat."}
        </Empty>
      )}
      {list.length > 0 &&
        (view === "grid" ? (
          <ul
            aria-label="Artifacts"
            className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-6"
          >
            {list.map((r) => (
              <ArtifactCard key={r.artifact.id} summary={r} onDelete={() => setDeleting(r)} />
            ))}
          </ul>
        ) : (
          <ul aria-label="Artifacts">
            {list.map((r) => (
              <ArtifactLine
                key={r.artifact.id}
                summary={r}
                meta={`${kindLine(r.artifact.kind, r.artifact.language)} · ${updatedText(r.artifact.updatedAt)} · ${r.conversationTitle}`}
                onDelete={() => setDeleting(r)}
              />
            ))}
          </ul>
        ))}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o) setDeleting(null);
        }}
        title="Delete artifact?"
        body={
          deleting
            ? `“${deleting.artifact.title}” (${KIND_LABELS[deleting.artifact.kind].toLowerCase()}) and all its versions will be deleted. The chat keeps its messages.`
            : ""
        }
        confirmLabel="Delete"
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.artifact.id);
        }}
      />
    </>
  );
}

/** A card: a picture of the artifact as a sheet that sticks out of a tray, and its title. */
function ArtifactCard({ summary, onDelete }: { summary: ArtifactSummary; onDelete: () => void }) {
  const open = useOpenArtifact();
  const { artifact } = summary;
  return (
    <li className="group relative">
      <span className="block h-[172px] overflow-hidden rounded-xl bg-sunken px-7 pt-9 transition-colors group-hover:bg-active">
        <ArtifactThumb
          artifact={artifact}
          size="card"
          className="h-full rounded-t-lg border-b-0 shadow-md"
        />
      </span>
      <span className="flex items-start gap-2 px-2 pt-3">
        <button type="button" onClick={() => open(artifact)} className={coverClass}>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-md text-fg">{artifact.title}</span>
            <span className="truncate text-sm text-fg-muted">
              {kindLine(artifact.kind, artifact.language)} · {updatedText(artifact.updatedAt)}
            </span>
            <span className="truncate text-sm text-fg-subtle">{summary.conversationTitle}</span>
          </span>
        </button>
        <DeleteButton title={artifact.title} onClick={onDelete} />
      </span>
    </li>
  );
}

function ViewSwitch() {
  const view = useUi((s) => s.libraryView);
  const set = useUi((s) => s.setLibraryView);
  const options = [
    ["grid", "Grid", LayoutGrid],
    ["list", "List", List],
  ] as const;
  return (
    <div role="group" aria-label="View" className="flex h-7 rounded-lg bg-sunken p-px">
      {options.map(([id, label, Icon]) => (
        <Tooltip key={id} label={label}>
          <button
            type="button"
            aria-label={label}
            aria-pressed={view === id}
            onClick={() => set(id)}
            className={cn(
              "inline-flex w-[26px] items-center justify-center rounded-[7px]",
              view === id ? "bg-raised text-fg shadow-sm" : "text-fg-muted hover:text-fg",
            )}
          >
            <Icon className="size-4" />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

function SortMenu() {
  const sort = useUi((s) => s.artifactsSort);
  const set = useUi((s) => s.setArtifactsSort);
  return (
    <MenuRoot>
      <Tooltip label="Sort">
        <MenuTrigger asChild>
          <IconButton size="sm" label="Sort" tooltip={false}>
            <ListFilter className="size-4" />
          </IconButton>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="end" className="min-w-[180px]">
        <MenuLabel>Sort by</MenuLabel>
        <MenuRadioGroup value={sort} onValueChange={(v) => set(v as ArtifactsSort)}>
          {SORTS.map(([v, text]) => (
            <MenuRadioItem key={v} value={v}>
              {text}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </MenuRoot>
  );
}

/** The menu of things to make; `tiles`: also those that have a tile. */
function MakeItems({ tiles = false }: { tiles?: boolean }) {
  const draft = useDraftChat();
  const navigate = useNavigate();
  return (
    <>
      {[...(tiles ? TILES : []), ...MORE_ARTIFACTS].map((x) => (
        <MenuItem key={x.id} onSelect={() => draft(x.prompt)}>
          <x.icon />
          {x.label}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuLabel>In Creative Studio</MenuLabel>
      {STUDIO_LINKS.map((x) => (
        <MenuItem key={x.to} onSelect={() => navigate(x.to)}>
          <x.icon />
          {x.label}
        </MenuItem>
      ))}
    </>
  );
}

/** Tiles that open a new chat with the start of a request, and a line for connected tools. */
function MakeSomething() {
  const draft = useDraftChat();
  const { data: servers } = useMcpServers();
  const connected = servers.some((s) => s.status === "running");
  return (
    <section aria-label="Make something" className="mb-10">
      <h2 className="mb-2.5 text-sm font-medium text-fg-muted">Make something</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
        {TILES.map((x) => (
          <button
            key={x.id}
            type="button"
            onClick={() => draft(x.prompt)}
            className="group/tile flex flex-col gap-1.5 text-left text-base text-fg"
          >
            <span
              className={cn(
                "relative flex h-[84px] w-full items-center justify-center overflow-hidden rounded-lg",
                TILE_CLASS[x.colour],
              )}
            >
              <x.icon
                aria-hidden
                strokeWidth={1}
                className="absolute -bottom-6 -right-5 size-24 -rotate-12 opacity-15"
              />
              <x.icon
                aria-hidden
                strokeWidth={1.75}
                className="size-9 transition-transform group-hover/tile:scale-110"
              />
            </span>
            <span className="truncate px-0.5">{x.label}</span>
          </button>
        ))}
        <MenuRoot>
          <Tooltip label="More">
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label="More to make"
                className="flex h-[84px] w-10 items-center justify-center rounded-lg bg-sunken text-fg-muted hover:bg-active hover:text-fg"
              >
                <Plus className="size-4" />
              </button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent align="end" className="min-w-[200px]">
            <MakeItems />
          </MenuContent>
        </MenuRoot>
      </div>
      {connected && (
        <div className="mt-5 rounded-xl bg-sunken px-4 py-3.5">
          <h2 className="mb-2.5 text-sm font-medium text-fg-muted">With your connected tools</h2>
          <button
            type="button"
            onClick={() => draft(ATTENTION_PROMPT)}
            className="inline-flex h-7 items-center gap-2 rounded-lg bg-active px-2.5 text-base text-fg hover:opacity-80"
          >
            <SunDim className="size-4" />
            What needs me today?
          </button>
        </div>
      )}
    </section>
  );
}
