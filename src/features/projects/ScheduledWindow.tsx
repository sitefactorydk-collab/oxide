import { Link } from "react-router";
import type { ScheduledTask } from "@/bindings";
import { Switch } from "@/features/mcp/ui";
import { useSetTaskEnabled } from "@/features/scheduled/queries";
import { describeNext, describeSchedule } from "@/features/scheduled/schedule";
import { errorMessage } from "@/lib/api";
import { Modal } from "./ProjectDialogs";

/** The project's scheduled tasks: when each runs, and its switch. A click opens the task. */
export function ScheduledWindow({
  tasks,
  error,
  open,
  onOpenChange,
  onAdd,
}: {
  tasks: ScheduledTask[];
  error: Error | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: () => void;
}) {
  const setEnabled = useSetTaskEnabled();
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="window"
      title="Scheduled"
      description="Each run starts a new chat in this project."
      actions={
        <button
          type="button"
          aria-label="Add scheduled task"
          onClick={onAdd}
          className="h-7 rounded-lg px-2 text-md text-fg hover:bg-hover active:bg-active"
        >
          Add
        </button>
      }
    >
      {error && (
        <p role="alert" className="text-base text-danger">
          {errorMessage(error)}
        </p>
      )}
      {!error && tasks.length === 0 && (
        <p className="py-6 text-center text-md text-fg-muted">No tasks in this project.</p>
      )}
      <ul
        aria-label="Scheduled tasks of this project"
        className="-mx-3 min-h-0 divide-y divide-line overflow-y-auto"
      >
        {tasks.map((t) => (
          <li key={t.id} className="flex items-center gap-3 px-3 hover:bg-hover">
            <Link to={`/scheduled/${t.id}`} className="flex min-w-0 flex-1 flex-col py-2.5">
              <span className="truncate text-md text-fg">{t.name}</span>
              <span className="truncate text-sm text-fg-muted">
                {describeSchedule(t.schedule)} · {describeNext(t)}
              </span>
            </Link>
            <Switch
              small
              checked={t.enabled}
              label={t.enabled ? `Pause ${t.name}` : `Resume ${t.name}`}
              onChange={(on) => setEnabled.mutate({ id: t.id, enabled: on })}
            />
          </li>
        ))}
      </ul>
    </Modal>
  );
}
