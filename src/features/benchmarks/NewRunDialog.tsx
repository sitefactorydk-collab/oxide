import { useState } from "react";
import { DialogButtons, Modal } from "@/features/projects/ProjectDialogs";
import { ModelPicker } from "@/features/composer/ModelPicker";
import { useGenerateOptions } from "@/features/composer/options";
import { findModel, modelNameFromId } from "@/features/models/models";
import { useModels, useNewChatModel } from "@/features/models/queries";
import { errorMessage } from "@/lib/api";
import { DEFAULT_TIMEOUT_SECS, MAX_TIMEOUT_SECS, MIN_TIMEOUT_SECS } from "./format";
import { useStartBenchmark } from "./queries";

/** Pick a model (with its thinking and effort), a label and the approval timeout; Start. */
export function NewRunDialog({
  open,
  onOpenChange,
  onStarted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted?: () => void;
}) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="New benchmark run">
      {open && (
        <NewRunForm
          onDone={(started) => {
            onOpenChange(false);
            if (started) onStarted?.();
          }}
        />
      )}
    </Modal>
  );
}

function NewRunForm({ onDone }: { onDone: (started: boolean) => void }) {
  const [defaultModel] = useNewChatModel();
  const { data: lists } = useModels();
  const [model, setModel] = useState(defaultModel);
  const [label, setLabel] = useState("");
  const [timeoutMin, setTimeoutMin] = useState(DEFAULT_TIMEOUT_SECS / 60);
  const options = useGenerateOptions();
  const start = useStartBenchmark();
  const modelName = findModel(lists, model)?.label ?? modelNameFromId(model);

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!model) return;
        start.mutate(
          {
            model,
            label: label.trim() || null,
            thinking: options.thinking,
            effort: options.effort,
            approvalTimeoutSecs: Math.round(timeoutMin * 60),
          },
          { onSuccess: () => onDone(true) },
        );
      }}
    >
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-fg">Model</span>
        <div className="flex items-center justify-between rounded-lg border border-line bg-raised px-1">
          <ModelPicker value={model} onChange={setModel} />
        </div>
        <span className="text-sm text-fg-muted">
          Thinking and effort are picked in the model menu, as in the composer.
        </span>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-fg">Label</span>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          aria-label="Label"
          placeholder={modelName || "The model's name"}
          maxLength={80}
          className="h-9 rounded-lg border border-line bg-raised px-3 text-md text-fg outline-none focus:border-accent"
        />
        <span className="text-sm text-fg-muted">
          Runs with the same label form one row on the leaderboard (e.g. “qwen3 8B q4 32k”).
        </span>
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-fg">Approval timeout</span>
        <span className="flex items-center gap-2">
          <input
            type="number"
            min={MIN_TIMEOUT_SECS / 60}
            max={MAX_TIMEOUT_SECS / 60}
            step={1}
            value={timeoutMin}
            onChange={(e) =>
              setTimeoutMin(
                Math.min(
                  MAX_TIMEOUT_SECS / 60,
                  Math.max(MIN_TIMEOUT_SECS / 60, Number(e.target.value) || 1),
                ),
              )
            }
            aria-label="Approval timeout in minutes"
            className="h-9 w-20 rounded-lg border border-line bg-raised px-3 text-md text-fg outline-none focus:border-accent"
          />
          <span className="text-base text-fg-muted">minutes (1–10)</span>
        </span>
        <span className="text-sm text-fg-muted">
          A card nobody answers in time is denied: the run goes on, and it counts against
          reliability.
        </span>
      </label>
      <p className="rounded-xl border border-line bg-sunken px-3.5 py-2.5 text-base text-fg-muted">
        The run takes over a fresh benchmark workspace and works on its own in Auto mode, with the
        kit's tools only. Its chat stays out of Recents; open it from here.
      </p>
      {start.error && <p className="text-sm text-danger">{errorMessage(start.error)}</p>}
      <DialogButtons
        onCancel={() => onDone(false)}
        submitLabel={start.isPending ? "Starting…" : "Start"}
        disabled={!model || start.isPending}
      />
    </form>
  );
}
