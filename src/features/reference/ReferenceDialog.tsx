import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { commands, type Conversation, type ReferenceDraft } from "@/bindings";
import { DiffView } from "@/features/extensions/SkillSavePreview";
import { DialogButtons, Modal, field } from "@/features/projects/ProjectDialogs";
import { projectKeys } from "@/features/projects/queries";
import { errorMessage, unwrap } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { REFERENCE_FOLDER, useReference, type ReferenceState } from "./store";

const secondary =
  "h-9 rounded-lg border border-line-strong px-3.5 text-base text-fg hover:bg-hover";

/**
 * Save to project context (Phase 54b): the chat's model reads the chat and drafts a note with
 * what later chats need; the user edits it and decides.
 */
export function ReferenceDialog() {
  const { chat, state, close } = useReference();
  return (
    <Modal
      open={chat !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      wide
      title="Save to project context"
      description="A note with what this chat found out, for later chats in the project."
    >
      {chat && <Step chat={chat} state={state} />}
    </Modal>
  );
}

function Step({ chat, state }: { chat: Conversation; state: ReferenceState }) {
  const { read, close } = useReference();
  switch (state.step) {
    case "reading":
      return (
        <div className="flex flex-col gap-4">
          <p role="status" className="flex items-center gap-2.5 py-6 text-md text-fg-muted">
            <LoaderCircle aria-hidden className="size-4 animate-spin" />
            Reading the chat and writing a draft. A long chat can take a few minutes.
          </p>
          <div className="flex justify-end">
            <button type="button" onClick={close} className={secondary}>
              Stop
            </button>
          </div>
        </div>
      );
    case "failed":
    case "nothing":
      return (
        <div className="flex flex-col gap-4">
          {state.step === "failed" ? (
            <p role="alert" className="text-md text-danger">
              The chat couldn’t be read: {state.error}
            </p>
          ) : (
            <div role="status" className="text-md">
              <p className="text-fg">Nothing here looks worth saving for later chats.</p>
              {state.reason && <p className="mt-1 text-base text-fg-muted">{state.reason}</p>}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={read} className={secondary}>
              Try again
            </button>
            <button
              type="button"
              onClick={close}
              className="h-9 rounded-lg bg-fg px-3.5 text-base font-medium text-app"
            >
              Close
            </button>
          </div>
        </div>
      );
    case "draft":
      return <DraftForm chat={chat} draft={state} />;
  }
}

function DraftForm({
  chat,
  draft,
}: {
  chat: Conversation;
  draft: Extract<ReferenceState, { step: "draft" }>;
}) {
  const { edit, discard } = useReference();
  const qc = useQueryClient();
  const [view, setView] = useState<"text" | "changes">(draft.diff ? "changes" : "text");
  const save = useMutation({
    mutationFn: () => unwrap(commands.saveReference(chat.id, draft.name, draft.text, draft.update)),
    onSuccess: (file) => {
      void qc.invalidateQueries({ queryKey: projectKeys.allKnowledge() });
      void qc.invalidateQueries({ queryKey: projectKeys.file(file.id) });
      toast(`Saved to the project: ${file.name}`);
      discard();
    },
  });
  const edited = draft.text !== draft.original;
  return (
    <form
      className="flex min-h-0 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {draft.update ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 text-base text-fg-muted">
            Updates{" "}
            <strong className="break-words font-medium text-fg">
              {REFERENCE_FOLDER}/{draft.name}.md
            </strong>
          </p>
          <div role="group" aria-label="View" className="flex rounded-lg bg-sunken p-0.5">
            {(["changes", "text"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={cn(
                  "h-7 rounded-md px-3 text-sm",
                  view === v ? "bg-raised text-fg shadow-sm" : "text-fg-muted hover:text-fg",
                )}
              >
                {v === "changes" ? "Changes" : "Whole note"}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <label className="flex flex-col gap-1.5 text-sm font-medium text-fg-muted">
          Name
          <input
            value={draft.name}
            onChange={(e) => edit({ name: e.target.value })}
            className={`${field} h-10`}
          />
          <span className="font-normal text-fg-subtle">
            Saved as a Markdown file in the folder “{REFERENCE_FOLDER}” under Context.
          </span>
        </label>
      )}
      {draft.update && view === "changes" && draft.diff ? (
        <div className="flex min-h-0 flex-col gap-2 overflow-auto">
          {edited && (
            <p className="text-sm text-fg-muted">
              The model’s changes. What you edited yourself is under Whole note.
            </p>
          )}
          <DiffView diff={draft.diff} label="Changes to the note" />
        </div>
      ) : (
        <textarea
          aria-label="The note"
          data-autofocus=""
          value={draft.text}
          onChange={(e) => edit({ text: e.target.value })}
          rows={16}
          className={`${field} min-h-40 resize-y py-2 font-mono text-base`}
        />
      )}
      {save.error && (
        <p role="alert" className="text-base text-danger">
          {errorMessage(save.error)}
        </p>
      )}
      <DialogButtons
        onCancel={discard}
        submitLabel={draft.update ? "Update note" : "Save"}
        disabled={!draft.name.trim() || !draft.text.trim() || save.isPending}
      />
    </form>
  );
}

/** The note on a `project_save` card: the changes for an update, else the whole text. */
export function ReferenceDetails({ draft }: { draft: ReferenceDraft }) {
  return (
    <div className="flex flex-col gap-2">
      {draft.diff && <DiffView diff={draft.diff} label="Changes to the note" />}
      {draft.diff ? (
        <details>
          <summary className="cursor-pointer text-sm text-fg-muted">The whole note</summary>
          <NoteText text={draft.text} />
        </details>
      ) : (
        <NoteText text={draft.text} />
      )}
    </div>
  );
}

function NoteText({ text }: { text: string }) {
  return (
    <pre
      aria-label="The note"
      className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-sunken px-3 py-2 font-mono text-xs leading-5 text-fg"
    >
      {text}
    </pre>
  );
}
