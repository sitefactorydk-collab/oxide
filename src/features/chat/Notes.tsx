import { Clock3, Pencil, X } from "lucide-react";
import { useEffect, useState } from "react";
import { commands, type ContentBlock } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { MessageAttachments } from "@/features/attachments/MessageAttachments";
import { useT } from "@/i18n";
import { errorMessage, unwrap } from "@/lib/api";
import { toast } from "@/lib/toast";
import { useStreams } from "./streams";
import { attachmentsOf } from "./thread";

/**
 * A note the user added while a reply ran (Phase 30), drawn inside the reply where the model
 * read it: a user bubble with a small “sent while Oxide was working” label.
 */
export function ReadNote({ text, attachments }: { text: string; attachments: ContentBlock[] }) {
  const t = useT();
  const files = attachmentsOf({ content: attachments });
  return (
    <div
      role="note"
      aria-label={t("notes.sentWhileWorking")}
      className="flex flex-col items-end gap-1"
    >
      <MessageAttachments blocks={files} />
      {text && (
        <div className="max-w-[85%] select-text whitespace-pre-wrap break-words rounded-2xl bg-bubble px-4 py-2.5 text-md leading-6 text-fg">
          {text}
        </div>
      )}
      <span className="text-xs text-fg-subtle">{t("notes.sentWhileWorking")}</span>
    </div>
  );
}

/**
 * The note waiting for the running reply's next step, at the end of the transcript, with
 * Edit (inline; Enter saves) and Remove (the text goes back to the message box).
 */
export function WaitingNote({ conversationId }: { conversationId: string }) {
  const t = useT();
  const note = useStreams((s) => s.notes[conversationId]);
  const setNote = useStreams((s) => s.setNote);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  // A window opened (or reloaded) while the reply runs asks the backend for its note.
  useEffect(() => {
    let gone = false;
    void commands
      .pendingChatNote(conversationId)
      .then((r) => {
        if (!gone && r.status === "ok" && r.data && !useStreams.getState().notes[conversationId]) {
          setNote(conversationId, r.data);
        }
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [conversationId, setNote]);

  // Read meanwhile: nothing left to edit.
  useEffect(() => {
    if (!note) setEditing(false);
  }, [note]);

  if (!note) return null;
  const files = note.attachments.map((a): ContentBlock =>
    a.kind === "image"
      ? { type: "image", mediaType: a.mediaType, source: { kind: "path", path: a.path } }
      : {
          type: "document",
          mediaType: a.mediaType,
          name: a.name,
          source: { kind: "path", path: a.path },
        },
  );

  const save = () => {
    const text = draft.trim();
    setEditing(false);
    if (text === note.text) return;
    unwrap(commands.editChatNote(conversationId, text)).catch((e: unknown) =>
      toast(errorMessage(e), "error"),
    );
  };
  const remove = () => {
    unwrap(commands.removeChatNote(conversationId)).catch((e: unknown) =>
      toast(errorMessage(e), "error"),
    );
  };

  return (
    <div role="group" aria-label={t("notes.label")} className="group flex flex-col items-end gap-1">
      <MessageAttachments blocks={attachmentsOf({ content: files })} />
      {editing ? (
        <div className="w-full max-w-[85%] rounded-2xl border border-line-strong bg-raised p-3 shadow-sm">
          <textarea
            aria-label={t("notes.editLabel")}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setEditing(false);
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                save();
              }
            }}
            rows={Math.min(8, draft.split("\n").length + 1)}
            className="block w-full resize-none bg-transparent text-md leading-6 outline-none"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="h-8 rounded-lg px-3 text-sm text-fg-muted hover:bg-hover"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              disabled={!draft.trim() && note.attachments.length === 0}
              onClick={save}
              className="h-8 rounded-lg bg-fg px-3 text-sm font-medium text-app disabled:opacity-40"
            >
              {t("common.save")}
            </button>
          </div>
        </div>
      ) : (
        note.text && (
          <div className="max-w-[85%] select-text whitespace-pre-wrap break-words rounded-2xl border border-dashed border-line-strong bg-bubble/60 px-4 py-2.5 text-md leading-6 text-fg-muted">
            {note.text}
          </div>
        )
      )}
      <div className="flex items-center gap-1">
        <span role="status" className="inline-flex items-center gap-1.5 text-xs text-fg-subtle">
          <Clock3 aria-hidden className="size-3.5" />
          {t("notes.waiting")}
        </span>
        {!editing && (
          <>
            <IconButton
              size="sm"
              label={t("notes.edit")}
              onClick={() => {
                setDraft(note.text);
                setEditing(true);
              }}
            >
              <Pencil className="size-4" />
            </IconButton>
            <IconButton size="sm" label={t("notes.remove")} onClick={remove}>
              <X className="size-4" />
            </IconButton>
          </>
        )}
      </div>
    </div>
  );
}
