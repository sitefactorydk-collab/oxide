import { Clock, Files, ScrollText, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { Project } from "@/bindings";
import { useScheduledTasks } from "@/features/scheduled/queries";
import { describeNext, formatSoon } from "@/features/scheduled/schedule";
import { TaskDialog } from "@/features/scheduled/TaskDialog";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";
import { ContextAddMenu } from "./ContextAddMenu";
import { ContextWindow } from "./ContextWindow";
import { GitHubRow } from "./GitHubRow";
import { contextCounts, count } from "./knowledge";
import { PermissionsWindow } from "./PermissionsWindow";
import { InstructionsDialog } from "./ProjectDialogs";
import { useProjectFolders, useProjectKnowledge } from "./queries";
import { ScheduledWindow } from "./ScheduledWindow";
import { RowAction, SideRow } from "./SideRow";
import { useContextAdd } from "./useContextAdd";
import { usePermissionNote } from "./usePermissionNote";

/** What a project has besides its chats: five quiet rows, each with a window behind it. */
export function ProjectSide({ project }: { project: Project }) {
  return (
    <>
      <InstructionsRow project={project} />
      <ContextRow projectId={project.id} />
      <GitHubRow project={project} />
      <ScheduledRow project={project} />
      <PermissionsRow projectId={project.id} />
    </>
  );
}

/** What a template holds, in the same rows. */
export function TemplateSide({ project }: { project: Project }) {
  return (
    <>
      <InstructionsRow project={project} template />
      <ContextRow projectId={project.id} template />
      <PermissionsRow projectId={project.id} template />
    </>
  );
}

function InstructionsRow({ project, template }: { project: Project; template?: boolean }) {
  const [open, setOpen] = useState(false);
  const note = project.instructions.trim().split("\n", 1)[0];
  return (
    <>
      <SideRow
        icon={ScrollText}
        name="Instructions"
        note={note}
        onOpen={() => setOpen(true)}
        action={
          <RowAction
            label={note ? "Edit instructions" : "Add instructions"}
            onClick={() => setOpen(true)}
          >
            {note ? "Edit" : "Add"}
          </RowAction>
        }
      />
      <InstructionsDialog
        project={project}
        template={template}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}

function ContextRow({ projectId, template }: { projectId: string; template?: boolean }) {
  const knowledge = useProjectKnowledge(projectId);
  const folders = useProjectFolders(projectId);
  const [open, setOpen] = useState(false);
  const add = useContextAdd(projectId, open, !template);
  const error = knowledge.error ?? folders.error;
  const loaded = knowledge.data && !folders.isPending;
  return (
    <>
      <SideRow
        icon={Files}
        name="Context"
        note={
          add.adding
            ? "Adding files…"
            : loaded
              ? contextCounts(knowledge.data.files.length, folders.data.length)
              : undefined
        }
        error={error && errorMessage(error)}
        onOpen={() => setOpen(true)}
        action={
          <ContextAddMenu add={add}>
            <RowAction label="Add context">Add</RowAction>
          </ContextAddMenu>
        }
      />
      <ContextWindow projectId={projectId} add={add} open={open} onOpenChange={setOpen} />
      {add.parts}
    </>
  );
}

function ScheduledRow({ project }: { project: Project }) {
  const { data, error, isPending } = useScheduledTasks();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const tasks = data.filter((t) => t.projectId === project.id);
  const [only] = tasks;
  const next = only && describeNext(only);
  const note =
    tasks.length > 1
      ? count(tasks.length, "task")
      : only?.enabled && only.nextRunAt
        ? formatSoon(only.nextRunAt)
        : next;
  return (
    <>
      <SideRow
        icon={Clock}
        name="Scheduled"
        note={note}
        hint={tasks.length > 1 ? note : next}
        error={error && errorMessage(error)}
        // Nothing to list yet: straight to a new task.
        onOpen={() => (tasks.length === 0 && !isPending && !error ? setCreating : setOpen)(true)}
        action={
          <RowAction label="Add scheduled task" onClick={() => setCreating(true)}>
            Add
          </RowAction>
        }
      />
      <ScheduledWindow
        tasks={tasks}
        error={error}
        open={open}
        onOpenChange={setOpen}
        onAdd={() => setCreating(true)}
      />
      <TaskDialog
        open={creating}
        onOpenChange={setCreating}
        projectId={project.id}
        stacked={open}
        onSaved={(t) => toast(`Created “${t.name}”`)}
      />
    </>
  );
}

function PermissionsRow({ projectId, template }: { projectId: string; template?: boolean }) {
  const permissions = usePermissionNote(projectId);
  const [open, setOpen] = useState(false);
  return (
    <>
      <SideRow
        icon={ShieldCheck}
        name="Permissions"
        note={permissions.known ? permissions.note : undefined}
        hint={permissions.known ? permissions.hint : undefined}
        error={permissions.error && errorMessage(permissions.error)}
        onOpen={() => setOpen(true)}
        action={
          <RowAction label="Edit permissions" onClick={() => setOpen(true)}>
            Edit
          </RowAction>
        }
      />
      <PermissionsWindow
        projectId={projectId}
        template={template}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
