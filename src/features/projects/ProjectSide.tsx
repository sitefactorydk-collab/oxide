import { Clock, Files, ScrollText, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { Project } from "@/bindings";
import {
  CAPABILITY_LABELS,
  CAPABILITY_SHORT,
  LEVEL_LABELS,
  useCapabilityRows,
} from "@/features/permissions/capabilities";
import { useScheduledTasks } from "@/features/scheduled/queries";
import { describeNext, formatSoon } from "@/features/scheduled/schedule";
import { TaskDialog } from "@/features/scheduled/TaskDialog";
import { useLevelGrants } from "@/features/tools/queries";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";
import { ContextAddMenu } from "./ContextAddMenu";
import { ContextWindow } from "./ContextWindow";
import { contextCounts, count } from "./knowledge";
import { PermissionsWindow } from "./PermissionsWindow";
import { InstructionsDialog } from "./ProjectDialogs";
import { useProjectFolders, useProjectKnowledge } from "./queries";
import { ScheduledWindow } from "./ScheduledWindow";
import { RowAction, SideRow } from "./SideRow";
import { useContextAdd } from "./useContextAdd";

/** What a project has besides its chats: four quiet rows, each with a window behind it. */
export function ProjectSide({ project }: { project: Project }) {
  return (
    <>
      <InstructionsRow project={project} />
      <ContextRow projectId={project.id} />
      <ScheduledRow project={project} />
      <PermissionsRow projectId={project.id} />
    </>
  );
}

function InstructionsRow({ project }: { project: Project }) {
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
      <InstructionsDialog project={project} open={open} onOpenChange={setOpen} />
    </>
  );
}

function ContextRow({ projectId }: { projectId: string }) {
  const knowledge = useProjectKnowledge(projectId);
  const folders = useProjectFolders(projectId);
  const [open, setOpen] = useState(false);
  const add = useContextAdd(projectId, open);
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

function PermissionsRow({ projectId }: { projectId: string }) {
  const rows = useCapabilityRows(undefined, projectId);
  const grants = useLevelGrants("project", projectId);
  const [open, setOpen] = useState(false);
  const error = rows.error ?? grants.error;
  const set = (rows.data ?? []).filter((r) => r.projectLevel !== null);
  const say = (names: typeof CAPABILITY_LABELS) =>
    set.map((r) => `${names[r.capability]}: ${LEVEL_LABELS[r.projectLevel ?? r.level]}`);
  const allowed = (grants.data ?? []).filter((g) => g.state === "allowed").length;
  const asks = (grants.data ?? []).length - allowed;
  const tools = [
    allowed > 0 && `${count(allowed, "tool")} allowed`,
    asks > 0 && count(asks, "tool asks", "tools ask"),
  ].filter(Boolean);
  // Little fits beside the name: one level by name, and with it only how many tools.
  const note = [
    ...(set.length > 1 ? [`${set.length} changed`] : say(CAPABILITY_SHORT)),
    ...(set.length > 0 && tools.length > 0 ? [count(allowed + asks, "tool")] : tools),
  ];
  const known = rows.data && grants.data;
  return (
    <>
      <SideRow
        icon={ShieldCheck}
        name="Permissions"
        note={known && (note.join(" · ") || "Default")}
        hint={known && ([...say(CAPABILITY_LABELS), ...tools].join(" · ") || "Default")}
        error={error && errorMessage(error)}
        onOpen={() => setOpen(true)}
        action={
          <RowAction label="Edit permissions" onClick={() => setOpen(true)}>
            Edit
          </RowAction>
        }
      />
      <PermissionsWindow projectId={projectId} open={open} onOpenChange={setOpen} />
    </>
  );
}
