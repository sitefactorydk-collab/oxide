import { Archive, ArrowUpDown, Ellipsis, FolderClosed, Pin, Plus, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import type { Project } from "@/bindings";
import { PrimaryButton } from "@/components/PageHeader";
import { IconButton } from "@/components/ui/IconButton";
import {
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRoot,
  MenuTrigger,
} from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import { sortProjects } from "@/features/sidebar/lists";
import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { useUi, type ProjectsSort } from "@/stores/ui";
import { NewProjectDialog } from "./NewProjectDialog";
import { ProjectMenuItems } from "./ProjectActions";
import { useProjectActions, useProjectDialogs } from "./projectHooks";
import { useProjects } from "./queries";

const SORTS: Array<[ProjectsSort, string]> = [
  ["updated", "Last updated"],
  ["created", "Date created"],
  ["name", "Alphabetical"],
];

export function ProjectsPage() {
  const { data: projects, isPending } = useProjects();
  const sort = useUi((s) => s.projectsSort);
  const setSort = useUi((s) => s.setProjectsSort);
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const archivedCount = projects.filter((p) => p.archived).length;

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return sortProjects(
      projects.filter(
        (p) =>
          p.archived === showArchived &&
          (!needle || `${p.name} ${p.description}`.toLowerCase().includes(needle)),
      ),
      sort,
    );
  }, [projects, q, showArchived, sort]);

  const closeSearch = () => {
    setQ("");
    setSearching(false);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-page px-6 py-10">
        <div className="mb-8 flex items-center justify-between gap-4">
          <h1 className="font-serif text-2xl font-normal tracking-tight text-fg">
            {showArchived ? "Archived projects" : "Projects"}
          </h1>
          <div className="flex items-center gap-1.5">
            {searching ? (
              <div className="flex h-9 w-64 items-center gap-2 rounded-lg border border-accent bg-raised px-2.5">
                <Search className="size-4 shrink-0 text-fg-muted" />
                <input
                  autoFocus
                  type="search"
                  aria-label="Search projects"
                  placeholder="Search projects…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") closeSearch();
                  }}
                  className="min-w-0 flex-1 bg-transparent text-md text-fg outline-none placeholder:text-fg-subtle"
                />
                <IconButton size="sm" label="Close search" onClick={closeSearch}>
                  <X className="size-4" />
                </IconButton>
              </div>
            ) : (
              <IconButton label="Search projects" onClick={() => setSearching(true)}>
                <Search className="size-[18px]" />
              </IconButton>
            )}
            <MenuRoot>
              <Tooltip label="Sort projects">
                <MenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Sort projects"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg"
                  >
                    <ArrowUpDown className="size-[18px]" />
                  </button>
                </MenuTrigger>
              </Tooltip>
              <MenuContent align="end" className="min-w-[180px]">
                <MenuRadioGroup value={sort} onValueChange={(v) => setSort(v as ProjectsSort)}>
                  {SORTS.map(([v, label]) => (
                    <MenuRadioItem key={v} value={v}>
                      {label}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuContent>
            </MenuRoot>
            {(archivedCount > 0 || showArchived) && (
              <button
                type="button"
                aria-pressed={showArchived}
                onClick={() => setShowArchived((v) => !v)}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-fg-muted hover:bg-hover hover:text-fg",
                  showArchived && "bg-active text-fg",
                )}
              >
                <Archive className="size-4" />
                {showArchived ? "Archived" : `Archived (${archivedCount})`}
              </button>
            )}
            <PrimaryButton onClick={() => setCreating(true)}>
              <Plus />
              New project
            </PrimaryButton>
          </div>
        </div>
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {list.map((p) => (
            <ProjectCard key={p.id} project={p} />
          ))}
        </ul>
        {!isPending && list.length === 0 && projects.length > 0 && (
          <p className="text-center text-fg-muted">
            {q.trim()
              ? "No projects match."
              : showArchived
                ? "No archived projects."
                : "No active projects."}
          </p>
        )}
        {!isPending && projects.length === 0 && (
          <div className="rounded-xl border border-dashed border-line-strong p-8 text-center">
            <p className="text-md text-fg">No projects yet</p>
            <p className="mt-1 text-base text-fg-muted">
              Projects keep related chats together under shared instructions.
            </p>
          </div>
        )}
      </div>
      <NewProjectDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

/**
 * A project on the Projects page: its name and last update. A pinned project shows its pin all
 * the time; the others show it, and the ⋯ menu, on hover.
 */
function ProjectCard({ project }: { project: Project }) {
  const { pinned, togglePin } = useProjectActions(project);
  const { edit, remove, dialogs } = useProjectDialogs(project);
  const [menuOpen, setMenuOpen] = useState(false);
  const hoverOnly = "opacity-0 focus-visible:opacity-100 group-hover:opacity-100";
  return (
    <li className="group relative">
      <Link
        to={`/project/${project.id}`}
        className={cn(
          "flex items-center gap-3 rounded-xl bg-sunken px-3.5 py-3 pr-24 transition-colors hover:bg-hover",
          menuOpen && "bg-hover",
        )}
      >
        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-raised text-fg-muted">
          <FolderClosed className="size-4" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="flex items-center gap-2">
            <span className="truncate text-md text-fg">{project.name}</span>
            {project.archived && (
              <span className="shrink-0 rounded-md bg-raised px-1.5 py-0.5 text-xs text-fg-subtle">
                Archived
              </span>
            )}
          </span>
          <span className="text-sm text-fg-subtle">{formatRelative(project.updatedAt)}</span>
        </span>
      </Link>
      <div className="absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-1">
        <MenuRoot open={menuOpen} onOpenChange={setMenuOpen}>
          <Tooltip label="More options">
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={`More options for ${project.name}`}
                className={cn(
                  "inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-active hover:text-fg",
                  menuOpen ? "opacity-100" : hoverOnly,
                )}
              >
                <Ellipsis className="size-4" />
              </button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent align="end">
            <ProjectMenuItems project={project} showPin onEdit={edit} onDelete={remove} />
          </MenuContent>
        </MenuRoot>
        <Tooltip label={pinned ? "Unpin project" : "Pin project"}>
          <button
            type="button"
            aria-label={`${pinned ? "Unpin" : "Pin"} project, ${project.name}`}
            aria-pressed={pinned}
            onClick={() => void togglePin()}
            className={cn(
              "inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-active hover:text-fg",
              pinned ? "bg-raised text-fg" : cn("text-fg-muted", hoverOnly),
            )}
          >
            <Pin className={cn("size-4", pinned && "fill-current")} />
          </button>
        </Tooltip>
      </div>
      {dialogs}
    </li>
  );
}
