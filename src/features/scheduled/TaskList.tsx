import { Info, MessageSquare, Play } from "lucide-react";
import { Link } from "react-router";
import type { ScheduledTask } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { Switch } from "@/features/mcp/ui";
import { useSettings } from "@/features/settings/queries";
import { useOpenSettings } from "@/features/settings/useOpenSettings";
import { useRunTask, useSetTaskEnabled } from "./queries";
import { RunStatusBadge } from "./RunStatusBadge";
import { describeNext, describeSchedule } from "./schedule";

/** Tasks run only while Oxide does: say so when closing the window quits it. */
export function RunsWhileOpenNote() {
  const { data: settings } = useSettings();
  const openSettings = useOpenSettings();
  if (!settings) return null;
  const { closeToTray, launchAtLogin } = settings.desktop;
  if (closeToTray && launchAtLogin) return null;
  return (
    <p className="mb-4 flex items-start gap-2 rounded-xl border border-line bg-sunken px-3.5 py-2.5 text-base text-fg-muted">
      <Info className="mt-0.5 size-4 shrink-0" />
      <span>
        Tasks run while Oxide is open or in the tray.{" "}
        {!closeToTray && "Closing the window quits Oxide, so tasks stop with it. "}
        {!launchAtLogin && "Oxide doesn't start when you sign in. "}
        <button
          type="button"
          onClick={() => openSettings("desktop")}
          className="text-accent hover:underline"
        >
          Settings → Desktop app
        </button>
      </span>
    </p>
  );
}

export function TaskRow({ task }: { task: ScheduledTask }) {
  const setEnabled = useSetTaskEnabled();
  const run = useRunTask();
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <Link to={`/scheduled/${task.id}`} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-md font-medium text-fg">{task.name}</span>
        <span className="truncate text-sm text-fg-muted">
          {describeSchedule(task.schedule)} · {describeNext(task)}
        </span>
      </Link>
      {task.lastRun?.status === "waitingApproval" && task.lastRun.conversationId && (
        <Link
          to={`/chat/${task.lastRun.conversationId}`}
          className="inline-flex shrink-0 items-center gap-1.5 text-sm text-accent hover:underline"
        >
          <MessageSquare className="size-4" />
          Open the chat to approve
        </Link>
      )}
      {task.lastRun && <RunStatusBadge status={task.lastRun.status} />}
      <IconButton
        label={`Run ${task.name} now`}
        onClick={() => run.mutate(task.id)}
        disabled={run.isPending}
      >
        <Play className="size-4" />
      </IconButton>
      <Switch
        checked={task.enabled}
        label={task.enabled ? `Pause ${task.name}` : `Resume ${task.name}`}
        onChange={(on) => setEnabled.mutate({ id: task.id, enabled: on })}
      />
    </li>
  );
}
