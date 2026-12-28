import { ArrowRight, Check, Clock, Lightbulb, ListFilter, Plus, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { useNavigate } from "react-router";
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
import { useScheduledTasks } from "@/features/scheduled/queries";
import { TaskDialog, type TaskStart } from "@/features/scheduled/TaskDialog";
import { RunsWhileOpenNote, TaskRow } from "@/features/scheduled/TaskList";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { Empty, NewMenu, Toolbar } from "./controls";
import { useDraftChat, useFilterParam } from "./hooks";
import { listTasks, type TasksShown, type TasksSort } from "./lists";
import { SUGGEST_TASKS_PROMPT } from "./make";
import { TEMPLATES, type TaskTemplate } from "./templates";

const SHOWN: ReadonlyArray<readonly [TasksShown, string]> = [
  ["all", "All"],
  ["on", "On"],
  ["paused", "Paused"],
];
const SORTS: ReadonlyArray<readonly [TasksSort, string]> = [
  ["next", "Next run"],
  ["name", "Name"],
];

/** Scheduled tasks: saved prompts that run on their own, each run in a new chat. */
export function ScheduledTab({ query }: { query: string }) {
  const { data: tasks, isPending, error } = useScheduledTasks();
  const [show, setShow] = useFilterParam("show", SHOWN, "all");
  const [sort, setSort] = useFilterParam("sort", SORTS, "next");
  // The new task's dialog: closed, empty, or started from a template.
  const [creating, setCreating] = useState<{ start?: TaskStart } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const navigate = useNavigate();
  const list = listTasks(tasks, query, show, sort);
  const use = (start: TaskTemplate) => {
    setChoosing(false);
    setCreating({ start });
  };

  return (
    <>
      <Toolbar>
        <MenuRoot>
          <Tooltip label="Filter and sort">
            <MenuTrigger asChild>
              <IconButton
                size="sm"
                label="Filter and sort"
                tooltip={false}
                className={cn(show !== "all" && "text-accent")}
              >
                <ListFilter className="size-4" />
              </IconButton>
            </MenuTrigger>
          </Tooltip>
          <MenuContent align="end" className="min-w-[180px]">
            <MenuLabel>Show</MenuLabel>
            <MenuRadioGroup value={show} onValueChange={(v) => setShow(v as TasksShown)}>
              {SHOWN.map(([v, text]) => (
                <MenuRadioItem key={v} value={v}>
                  {text}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            <MenuSeparator />
            <MenuLabel>Sort by</MenuLabel>
            <MenuRadioGroup value={sort} onValueChange={(v) => setSort(v as TasksSort)}>
              {SORTS.map(([v, text]) => (
                <MenuRadioItem key={v} value={v}>
                  {text}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </MenuRoot>
        <NewMenu>
          <MenuItem onSelect={() => setCreating({})}>
            <Plus />
            New task
          </MenuItem>
          <MenuSeparator />
          <MenuLabel>From a template</MenuLabel>
          {TEMPLATES.map((x) => (
            <MenuItem key={x.id} onSelect={() => use(x)}>
              <x.icon />
              {x.name}
            </MenuItem>
          ))}
        </NewMenu>
      </Toolbar>
      <RunsWhileOpenNote />
      {error && (
        <p role="alert" className="text-danger">
          Couldn’t load the tasks: {errorMessage(error)}
        </p>
      )}
      {list.length > 0 && (
        <ul
          aria-label="Scheduled tasks"
          className="flex flex-col divide-y divide-line overflow-hidden rounded-xl border border-line bg-raised"
        >
          {list.map((t) => (
            <TaskRow key={t.id} task={t} />
          ))}
        </ul>
      )}
      {tasks.length > 0 && list.length === 0 && <Empty>No tasks match.</Empty>}
      {!isPending && !error && tasks.length === 0 && (
        <NoTasks onUse={use} onTemplates={() => setChoosing(true)} />
      )}
      <TemplatesDialog open={choosing} onOpenChange={setChoosing} onUse={use} />
      <TaskDialog
        open={creating !== null}
        onOpenChange={(o) => {
          if (!o) setCreating(null);
        }}
        start={creating?.start}
        onSaved={(t) => navigate(`/scheduled/${t.id}`)}
      />
    </>
  );
}

function NoTasks({
  onUse,
  onTemplates,
}: {
  onUse: (t: TaskTemplate) => void;
  onTemplates: () => void;
}) {
  const draft = useDraftChat();
  return (
    <div className="mx-auto flex max-w-[500px] flex-col items-center pt-8 text-center">
      <Runs />
      <p className="mt-7 text-md font-medium text-fg">No scheduled tasks yet</p>
      <p className="mt-1 text-base text-fg-muted">
        A task sends a prompt on its own, at the times you pick. Each run is a chat you can read
        later.
      </p>
      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={() => draft(SUGGEST_TASKS_PROMPT)}
          className="inline-flex h-7 items-center gap-2 rounded-lg bg-sunken px-2.5 text-base text-fg hover:bg-active"
        >
          <Lightbulb className="size-4" />
          Suggest tasks
        </button>
        <button
          type="button"
          onClick={onTemplates}
          className="inline-flex h-7 items-center gap-2 rounded-lg px-2.5 text-base text-fg hover:bg-hover"
        >
          Templates
          <ArrowRight className="size-4" />
        </button>
      </div>
      <TemplateGrid templates={TEMPLATES.slice(0, 4)} onUse={onUse} className="mt-9 w-full" />
    </div>
  );
}

/** Three runs of one task as small sheets: two done, the next one waiting. */
function Runs() {
  const runs = [
    { day: "Mon", done: true },
    { day: "Tue", done: true },
    { day: "Wed", done: false },
  ];
  return (
    <div aria-hidden className="flex items-center">
      {runs.map(({ day, done }, i) => (
        <div key={day} className="flex items-center">
          {i > 0 && <span className="w-6 border-t border-dashed border-line-strong" />}
          <div
            className={cn(
              "flex w-32 flex-col gap-2 rounded-lg border p-3 text-left",
              done ? "border-line bg-raised shadow-md" : "border-dashed border-line-strong",
            )}
          >
            <span className="flex items-center justify-between text-xs text-fg-muted">
              {day} 08:00
              {done ? (
                <Check className="size-3.5 text-success" />
              ) : (
                <Clock className="size-3.5 text-accent" />
              )}
            </span>
            <span className="h-1.5 w-full rounded-full bg-active" />
            <span className="h-1.5 w-2/3 rounded-full bg-active" />
          </div>
        </div>
      ))}
    </div>
  );
}

function TemplateGrid({
  templates,
  onUse,
  className,
}: {
  templates: TaskTemplate[];
  onUse: (t: TaskTemplate) => void;
  className?: string;
}) {
  return (
    <ul aria-label="Templates" className={cn("grid grid-cols-1 gap-2 sm:grid-cols-2", className)}>
      {templates.map((x) => (
        <li key={x.id}>
          <button
            type="button"
            onClick={() => onUse(x)}
            className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-hover"
          >
            <span className="flex size-[42px] shrink-0 items-center justify-center rounded-lg border border-line bg-raised text-fg">
              <x.icon aria-hidden className="size-[18px]" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-md text-fg">{x.name}</span>
              <span className="truncate text-sm text-fg-muted">{x.when}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function TemplatesDialog({
  open,
  onOpenChange,
  onUse,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUse: (t: TaskTemplate) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Dialog.Content className="ox-pop fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-48px)] w-[min(600px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-line bg-app p-6 shadow-lg outline-none">
          <div className="flex items-center justify-between">
            <Dialog.Title className="font-serif text-xl font-normal text-fg">
              Task templates
            </Dialog.Title>
            <Dialog.Close asChild>
              <IconButton tooltip={false} size="sm" label="Close">
                <X className="size-4" />
              </IconButton>
            </Dialog.Close>
          </div>
          <Dialog.Description className="mb-4 mt-1 text-base text-fg-muted">
            Pick one, then change what it says before you save it.
          </Dialog.Description>
          <TemplateGrid templates={TEMPLATES} onUse={onUse} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
