import { ArrowUp, Upload } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { commands, type Attachment } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { Tooltip } from "@/components/ui/Tooltip";
import { AttachmentChips } from "@/features/attachments/AttachmentChips";
import { limitsSummary } from "@/features/attachments/limits";
import { useAttachments } from "@/features/attachments/useAttachments";
import { ContextMeter } from "@/features/context/ContextMeter";
import { DictationButton } from "@/features/dictation/DictationButton";
import { findListing, findModel } from "@/features/models/models";
import { useModels } from "@/features/models/queries";
import { isExtensionFile, useExtensionDrop } from "@/features/extensions/store";
import { useOpenSettings } from "@/features/settings/useOpenSettings";
import { useFolderControls } from "@/features/workspace/folders";
import { FolderChips } from "@/features/workspace/FolderChips";
import { useT } from "@/i18n";
import { useStreams } from "@/features/chat/streams";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { inTauri } from "@/lib/platform";
import { toast } from "@/lib/toast";
import { useInserts } from "./inserts";
import { ModelPicker } from "./ModelPicker";
import { PlusMenu } from "./PlusMenu";
import { PermissionModeMenu } from "@/features/permissions/PermissionModeMenu";
import { useFileDrop } from "./useFileDrop";

const MAX_HEIGHT = 320;

/**
 * The message composer.
 * - `home`: large box; the folders, the permission mode and the model stand below it (New chat
 *   and a project's page).
 * - `reply`: compact box with the toolbar underneath (conversation view).
 *
 * Files can be added with the "+" menu (native picker), by dropping them anywhere on the
 * window, or by pasting (screenshots). They're prepared by the backend straight away; Send
 * waits until every file is ready.
 *
 * While a reply runs in `conversationId`, the box stays usable (Phase 30): Enter adds what's
 * typed as a note the model reads after its current step (or as the next message, when the
 * reply ends first). A note taken back (Remove, Stop) comes back into the box.
 */
export function Composer({
  value,
  onChange,
  onSubmit,
  variant,
  modelId,
  onModelChange,
  streaming = false,
  onStop,
  placeholder,
  autoFocus,
  takesInserts = false,
  conversationId,
  projectId = null,
  leafId = null,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: (text: string, attachments: Attachment[]) => void;
  variant: "home" | "reply";
  /** Model the message goes to (`<providerId>/<model>`). */
  modelId: string;
  onModelChange: (id: string) => void;
  streaming?: boolean;
  onStop?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** Text inserted from a workspace (`useInserts`) goes into this box. */
  takesInserts?: boolean;
  /** The chat this composer writes in (`undefined` on the new chat screens). */
  conversationId?: string;
  /** The project a new chat starts in (its linked folders show as chips; Phase 33). */
  projectId?: string | null;
  /** The last message of the thread shown (for the context meter). */
  leafId?: string | null;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const files = useAttachments();
  const folders = useFolderControls(conversationId, projectId);
  const { data: models } = useModels();
  const model = findModel(models, modelId);
  const providerKind = findListing(models, modelId)?.providerKind;

  const { addPaths, addFiles } = files;
  const openSettings = useOpenSettings();
  const dropHandlers = useMemo(
    () => ({
      onPaths: (paths: string[]) => {
        // A desktop extension opens its install dialog instead of being attached.
        const bundle = paths.find(isExtensionFile);
        if (bundle) {
          useExtensionDrop.getState().request(bundle);
          openSettings("extensions");
        }
        const rest = paths.filter((p) => !isExtensionFile(p));
        if (rest.length === 0) return;
        addPaths(rest);
        textareaRef.current?.focus();
      },
      onFiles: (list: File[]) => {
        addFiles(list);
        textareaRef.current?.focus();
      },
    }),
    [addPaths, addFiles, openSettings],
  );
  const dragging = useFileDrop(dropHandlers);

  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, MAX_HEIGHT)}px`;
    ta.style.overflowY = ta.scrollHeight > MAX_HEIGHT ? "auto" : "hidden";
  }, [value]);

  const hasContent = value.trim().length > 0 || files.ready.length > 0;
  const canSend = hasContent && !files.busy;
  // Notes while a reply runs: only in a chat (not on the new chat screens).
  const notes = streaming && conversationId !== undefined;

  // A note taken back (Remove, Stop, a failed reply) returns to the box, before what's there.
  const valueRef = useRef(value);
  const submitRef = useRef(onSubmit);
  useLayoutEffect(() => {
    valueRef.current = value;
    submitRef.current = onSubmit;
  });
  const returned = useStreams((s) => (conversationId ? s.returned[conversationId] : undefined));
  useEffect(() => {
    if (!conversationId || !returned) return;
    const r = useStreams.getState().takeReturned(conversationId);
    if (!r) return;
    const current = valueRef.current.trim();
    const text = r.note.text.trim();
    onChange(text && current ? `${text}\n\n${current}` : text || current);
    if (r.note.attachments.length > 0) {
      const attachments = r.note.attachments;
      files.addPrepared(attachments[0]?.name ?? "note", () => Promise.resolve(attachments));
    }
    textareaRef.current?.focus();
    // `files` and `onChange` change identity on every render; only a new note matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returned, conversationId]);

  // Text the scene or the models beside this chat put into its box.
  const waiting = useInserts((x) => (takesInserts ? x.waiting : null));
  useEffect(() => {
    if (waiting === null) return;
    const text = useInserts.getState().take();
    if (text === null) return;
    const current = valueRef.current.trimEnd();
    onChange(current ? `${current}\n${text}` : text);
    const ta = textareaRef.current;
    ta?.focus();
    // After the new text is in the box: the user goes on writing behind it.
    requestAnimationFrame(() => ta?.setSelectionRange(ta.value.length, ta.value.length));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
  }, [waiting]);

  const queueNote = (cid: string, text: string) => {
    const attachments = files.ready;
    void commands
      .queueChatNote(cid, text, attachments)
      .then((res) => {
        if (res.status === "error") {
          toast(res.error.message, "error");
          return;
        }
        if (res.data === null) {
          // The reply ended meanwhile: an ordinary message then, once the window has the
          // finished reply (so the message goes under it).
          void afterReply(cid).then(() => submitRef.current(text, attachments));
        } else {
          onChange("");
        }
        files.clear();
      })
      .catch((e: unknown) => toast(errorMessage(e), "error"));
  };

  const submit = () => {
    if (!canSend) return;
    if (streaming) {
      if (notes) queueNote(conversationId, value.trim());
      return;
    }
    onSubmit(value.trim(), files.ready);
    files.clear();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(e.clipboardData?.files ?? []);
    if (pasted.length === 0) return;
    e.preventDefault();
    addFiles(pasted, true);
  };

  const pickFiles = () => {
    if (!inTauri) {
      fileInputRef.current?.click();
      return;
    }
    void commands.pickFiles().then((res) => {
      if (res.status === "ok" && res.data.length) addPaths(res.data);
      textareaRef.current?.focus();
    });
  };

  const t = useT();
  const sendLabel = files.busy ? "Preparing files…" : t("composer.send");
  const textarea = (
    <textarea
      ref={textareaRef}
      aria-label={t("composer.message")}
      aria-describedby="composer-hint"
      rows={1}
      value={value}
      autoFocus={autoFocus}
      placeholder={
        notes
          ? t("notes.placeholder")
          : (placeholder ??
            (variant === "home" ? t("composer.homePlaceholder") : t("composer.replyPlaceholder")))
      }
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      className={cn(
        "block w-full resize-none bg-transparent text-prose leading-6 text-fg outline-none",
        variant === "home" ? "min-h-10 px-1" : "min-h-6 py-1",
      )}
    />
  );

  const sendButton = streaming ? (
    <div className="flex items-center gap-1">
      {notes && hasContent && (
        <Tooltip
          label={files.busy ? sendLabel : t("notes.add")}
          shortcut={files.busy ? undefined : "Enter"}
        >
          <button
            type="button"
            aria-label={t("notes.add")}
            disabled={!canSend}
            onClick={submit}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-35"
          >
            <ArrowUp className="size-4" strokeWidth={2.25} />
          </button>
        </Tooltip>
      )}
      <IconButton label={t("composer.stop")} onClick={onStop} className="text-fg">
        <span className="size-3 rounded-[3px] bg-current" />
      </IconButton>
    </div>
  ) : (
    <Tooltip label={sendLabel} shortcut={files.busy ? undefined : "Enter"}>
      <button
        type="button"
        aria-label={t("composer.send")}
        disabled={!canSend}
        onClick={submit}
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-35"
      >
        <ArrowUp className="size-[18px]" strokeWidth={2.25} />
      </button>
    </Tooltip>
  );

  const mic = (
    <DictationButton
      onText={(text) => {
        onChange(value.trim() ? `${value.trimEnd()} ${text}` : text);
        textareaRef.current?.focus();
      }}
    />
  );

  const tools = (
    <>
      <PlusMenu
        onPickFiles={pickFiles}
        onPickFolder={() => void folders.pick()}
        limits={files.limits}
        conversationId={conversationId}
        onAttach={files.addPrepared}
      />
    </>
  );

  const modeMenu = (
    <PermissionModeMenu
      conversationId={conversationId}
      projectId={projectId}
      modelSeesImages={model?.capabilities.images ?? true}
    />
  );
  const modelPicker = <ModelPicker value={modelId} onChange={onModelChange} />;

  return (
    <div className="w-full">
      <span id="composer-hint" className="sr-only">
        Enter sends, Shift+Enter adds a line. Paste or drop files to attach them.
      </span>
      <div
        className={cn(
          "rounded-2xl border border-line bg-raised shadow-composer transition-colors focus-within:border-line-strong",
          variant === "home" ? "px-3 pb-[5px] pt-[11px]" : "px-3 py-2",
        )}
      >
        {variant === "reply" && <FolderChips folders={folders.folders} onRemove={folders.remove} />}
        {files.items.length > 0 && (
          <AttachmentChips
            items={files.items}
            onRemove={files.remove}
            caps={model?.capabilities}
            providerKind={providerKind}
          />
        )}
        {variant === "home" ? (
          <>
            {textarea}
            <div className="-ml-1.5 mt-1.5 flex items-center gap-1">
              {tools}
              <div className="flex-1" />
              {mic}
              {sendButton}
            </div>
          </>
        ) : (
          <div className="flex items-end gap-2 pl-1">
            <div className="min-w-0 flex-1">{textarea}</div>
            {mic}
            {sendButton}
          </div>
        )}
      </div>

      {variant === "home" && (
        <div className="mt-1 flex items-start gap-3 px-3">
          <div className="min-w-0 flex-1">
            <FolderChips quiet folders={folders.folders} onRemove={folders.remove} />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {modelPicker}
            {modeMenu}
          </div>
        </div>
      )}

      {variant === "reply" && (
        <div className="mt-1.5 flex items-center gap-1 px-1 @container">
          {tools}
          <div className="min-w-0 flex-1">
            {/* In a narrow chat the buttons need the room. */}
            <p className="hidden truncate px-2 text-center text-sm text-fg-subtle @lg:block">
              AI can be wrong. Check anything important.
            </p>
          </div>
          {conversationId && (
            <ContextMeter
              conversationId={conversationId}
              leafId={leafId}
              modelId={modelId}
              streaming={streaming}
            />
          )}
          {modeMenu}
          {modelPicker}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        aria-label="Add files"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          if (list.length) addFiles(list);
          e.target.value = "";
          textareaRef.current?.focus();
        }}
      />

      {dragging && createPortal(<DropOverlay hint={limitsSummary(files.limits)} />, document.body)}
    </div>
  );
}

/** Resolves once no reply runs in `cid` (at most a few seconds), and the view has caught up. */
function afterReply(cid: string): Promise<void> {
  return new Promise((resolve) => {
    const done = () => setTimeout(resolve, 50);
    if (!useStreams.getState().live[cid]) return done();
    const timer = setTimeout(() => {
      stop();
      done();
    }, 5000);
    const stop = useStreams.subscribe((s) => {
      if (!s.live[cid]) {
        clearTimeout(timer);
        stop();
        done();
      }
    });
  });
}

function DropOverlay({ hint }: { hint: string }) {
  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-overlay p-8">
      <div className="ox-pop flex h-full max-h-80 w-full max-w-xl flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-accent bg-raised/95 px-8 text-center shadow-lg">
        <span className="inline-flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent">
          <Upload className="size-6" />
        </span>
        <p className="font-serif text-xl text-fg">Drop files to add them to the chat</p>
        <p className="text-sm text-fg-muted">Images, PDFs, text and code files</p>
        <p className="text-xs text-fg-subtle">{hint}</p>
      </div>
    </div>
  );
}
