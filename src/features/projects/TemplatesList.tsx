import { Copy, Ellipsis, LayoutTemplate, SquarePen, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useMatch, useNavigate } from "react-router";
import type { ProjectTemplate } from "@/bindings";
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import { errorMessage } from "@/lib/api";
import { formatRelative } from "@/lib/time";
import { toast } from "@/lib/toast";
import { NewProjectDialog } from "./NewProjectDialog";
import { ConfirmDialog, EditProjectDialog } from "./ProjectDialogs";
import { templateHolds } from "./templateHolds";
import { TEMPLATES_PATH, useDeleteProject, useDuplicateTemplate } from "./queries";

export function TemplateCard({ template }: { template: ProjectTemplate }) {
  const { project } = template;
  const [using, setUsing] = useState(false);
  return (
    <li className="relative">
      <Link
        to={`/template/${project.id}`}
        className="flex h-full items-start gap-3 rounded-xl bg-sunken px-3.5 py-3 pr-28 transition-colors hover:bg-hover"
      >
        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-raised text-fg-muted">
          <LayoutTemplate className="size-4" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-md text-fg">{project.name}</span>
          {project.description && (
            <span className="line-clamp-2 text-sm text-fg-muted">{project.description}</span>
          )}
          <span className="text-sm text-fg-subtle">{templateHolds(template)}</span>
          <span className="text-sm text-fg-subtle">
            Changed {formatRelative(project.updatedAt)}
          </span>
        </span>
      </Link>
      <div className="absolute right-3 top-3 flex items-center gap-1">
        <button
          type="button"
          aria-label={`Use ${project.name}`}
          onClick={() => setUsing(true)}
          className="h-7 rounded-md border border-line bg-raised px-2.5 text-sm text-fg hover:bg-hover"
        >
          Use
        </button>
        <TemplateMenu template={template} />
      </div>
      <NewProjectDialog open={using} onOpenChange={setUsing} templateId={project.id} />
    </li>
  );
}

/** The ⋯ menu of a template: Edit details, Duplicate, Delete. */
export function TemplateMenu({ template }: { template: ProjectTemplate }) {
  const { project } = template;
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const duplicate = useDuplicateTemplate();
  const del = useDeleteProject();
  const navigate = useNavigate();
  const onPage = useMatch(`/template/${project.id}`) !== null;
  const failed = (e: unknown) => toast(errorMessage(e), "error");
  return (
    <>
      <MenuRoot>
        <Tooltip label="Template options">
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label={`Options for ${project.name}`}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-active hover:text-fg"
            >
              <Ellipsis className="size-4" />
            </button>
          </MenuTrigger>
        </Tooltip>
        <MenuContent align="end">
          <MenuItem onSelect={() => setEditing(true)}>
            <SquarePen />
            Edit details
          </MenuItem>
          <MenuItem
            onSelect={() =>
              duplicate.mutate(project.id, {
                onSuccess: (copy) => navigate(`/template/${copy.id}`),
                onError: failed,
              })
            }
          >
            <Copy />
            Duplicate
          </MenuItem>
          <MenuSeparator />
          <MenuItem danger onSelect={() => setConfirming(true)}>
            <Trash2 />
            Delete
          </MenuItem>
        </MenuContent>
      </MenuRoot>
      <EditProjectDialog project={project} open={editing} onOpenChange={setEditing} />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Delete the template “${project.name}”?`}
        body="Its instructions, files and permissions are deleted. Projects made from it stay as they are."
        confirmLabel="Delete template"
        onConfirm={() =>
          del.mutate(project.id, {
            onSuccess: () => {
              if (onPage) navigate(TEMPLATES_PATH);
            },
            onError: failed,
          })
        }
      />
    </>
  );
}

/** What the Projects page shows for templates in place of its projects. */
export function TemplatesList({
  templates,
  loaded,
  searching,
  error,
}: {
  templates: ProjectTemplate[];
  loaded: boolean;
  /** A search left some out. */
  searching: boolean;
  error: unknown;
}): ReactNode {
  if (error) {
    return (
      <p role="alert" className="text-md text-danger">
        {errorMessage(error)}
      </p>
    );
  }
  if (!loaded) return null;
  if (templates.length === 0) {
    return searching ? (
      <p className="text-center text-fg-muted">No templates match.</p>
    ) : (
      <div className="rounded-xl border border-dashed border-line-strong p-8 text-center">
        <p className="text-md text-fg">No templates yet</p>
        <p className="mt-1 text-base text-fg-muted">
          Open a project you want to use again, and choose “Save as template…” in its ⋯ menu.
        </p>
      </div>
    );
  }
  return (
    // By the page's own width: the sidebar can be wide or hidden.
    <div className="@container">
      <ul aria-label="Templates" className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
        {templates.map((t) => (
          <TemplateCard key={t.project.id} template={t} />
        ))}
      </ul>
    </div>
  );
}
