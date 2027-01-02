import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Info,
  Pencil,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { Popover as P } from "radix-ui";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import type { Compaction, Feedback, Message, Rating, StopReason, Usage } from "@/bindings";
import { Markdown } from "@/components/markdown/Markdown";
import { IconButton } from "@/components/ui/IconButton";
import { Tooltip } from "@/components/ui/Tooltip";
import { MessageAttachments } from "@/features/attachments/MessageAttachments";
import { CompactionDivider } from "@/features/context/CompactionDivider";
import { useModelLabel } from "@/features/models/queries";
import { cn } from "@/lib/cn";
import { useCopy } from "@/lib/useCopy";
import { ToolCallBlock } from "@/features/tools/ToolCallBlock";
import { ToolGroup } from "@/features/tools/ToolGroup";
import { Clock, Spinner, StatusLabel } from "@/features/tools/StatusLine";
import { useSteadyLabel } from "@/features/tools/useSteadyLabel";
import { useT } from "@/i18n";
import {
  groupItems,
  latestSentence,
  type TranscriptEntry,
  type TranscriptItem,
} from "@/features/tools/toolGroups";
import { replySegments } from "@/features/tools/toolView";
import { ClaimCheckBlock } from "./ClaimCheck";
import { ReadNote } from "./Notes";
import { usageSections } from "./usageTime";
import { useStreams } from "./streams";
import { attachmentsOf, messageText, thinkingOf, type ThinkingInfo } from "./thread";

/** Position among a message's versions (edits or regenerated replies), when it has several. */
export interface Versions {
  index: number;
  count: number;
}

function Actions({ children, visible }: { children: ReactNode; visible?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center gap-0.5 transition-opacity",
        visible ? "opacity-100" : "opacity-0 focus-within:opacity-100 group-hover:opacity-100",
      )}
    >
      {children}
    </div>
  );
}

/** ‹ 2 / 3 › between versions of a message. */
function BranchNav({
  versions,
  onSelect,
}: {
  versions: Versions;
  onSelect: (index: number) => void;
}) {
  const { index, count } = versions;
  return (
    <div role="group" aria-label="Versions" className="flex items-center text-sm text-fg-muted">
      <IconButton
        size="sm"
        label="Previous version"
        disabled={index === 0}
        onClick={() => onSelect(index - 1)}
      >
        <ChevronLeft className="size-4" />
      </IconButton>
      <span
        aria-label={`Version ${index + 1} of ${count}`}
        className="min-w-9 text-center tabular-nums"
      >
        {index + 1} / {count}
      </span>
      <IconButton
        size="sm"
        label="Next version"
        disabled={index >= count - 1}
        onClick={() => onSelect(index + 1)}
      >
        <ChevronRight className="size-4" />
      </IconButton>
    </div>
  );
}

/** The info button under a reply: a click shows its model, tokens, speed and where its time went. */
function UsageInfo({
  usage,
  model,
  stopReason,
}: {
  usage: Usage;
  model: string | null;
  stopReason: StopReason | null;
}) {
  const label = useModelLabel(model ?? "");
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const outside = useRef(false);
  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <Tooltip label="Click to view stats…" hidden={open}>
        <P.Trigger asChild>
          <button
            ref={button}
            type="button"
            aria-label="Reply stats"
            // The focus that comes back from the closed panel doesn't bring up the hint.
            onFocus={(e) => {
              if (returning.current) e.preventDefault();
            }}
            className="inline-flex size-7 items-center justify-center rounded-md text-fg-subtle hover:bg-hover hover:text-fg aria-expanded:bg-hover aria-expanded:text-fg"
          >
            <Info className="size-4" />
          </button>
        </P.Trigger>
      </Tooltip>
      <P.Portal>
        <P.Content
          side="bottom"
          sideOffset={6}
          collisionPadding={8}
          aria-label="Reply stats"
          onInteractOutside={() => {
            outside.current = true;
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            // After a press elsewhere, the focus stays there.
            if (!outside.current) {
              returning.current = true;
              button.current?.focus();
              returning.current = false;
            }
            outside.current = false;
          }}
          className="ox-pop z-50 w-68 select-text rounded-md bg-tooltip px-2 py-2.5 text-xs text-tooltip-fg shadow-md outline-none"
        >
          {model && <div className="break-words font-medium">{label}</div>}
          {usageSections(usage, stopReason).map((section) => (
            <section
              key={section.title}
              className="mt-2 border-t border-current/15 pt-2 first:mt-0 first:border-0 first:pt-0"
            >
              <div className="mb-0.5 opacity-60">{section.title}</div>
              <dl>
                {section.rows.map((row) => (
                  <div key={row.label} className="flex justify-between gap-4 leading-5">
                    <dt className={cn(row.part && "pl-3 opacity-70")}>{row.label}</dt>
                    <dd className={cn("shrink-0 tabular-nums", row.part && "opacity-70")}>
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

export const UserMessage = memo(function UserMessage({
  message,
  versions,
  onSelectVersion,
  onEdit,
  replying = false,
}: {
  message: Message;
  versions: Versions | null;
  onSelectVersion: (message: Message, index: number) => void;
  /** Sends the edited text, stopping the running reply first if asked. False when it failed. */
  onEdit: (message: Message, text: string, stopFirst: boolean) => Promise<boolean>;
  /** A reply is being written in this chat. */
  replying?: boolean;
}) {
  const [copied, copy] = useCopy();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState<"saving" | "stopping" | null>(null);
  const [draft, setDraft] = useState("");
  const text = messageText(message);
  const files = attachmentsOf(message);

  if (editing) {
    const canSave = !saving && (draft.trim() !== "" || files.length > 0);
    const stopFirst = saving ? saving === "stopping" : replying;
    const save = async () => {
      setSaving(replying ? "stopping" : "saving");
      const sent = await onEdit(message, draft.trim(), replying);
      setSaving(null);
      if (sent) setEditing(false);
    };
    return (
      <div className="flex flex-col items-end gap-2">
        <MessageAttachments blocks={files} />
        <div className="w-full max-w-[85%] rounded-2xl border border-line-strong bg-raised p-3 shadow-sm">
          <textarea
            aria-label="Edit message"
            autoFocus
            value={draft}
            readOnly={saving !== null}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !saving) setEditing(false);
            }}
            rows={Math.min(8, draft.split("\n").length + 1)}
            className="block w-full resize-none bg-transparent text-md leading-6 outline-none"
          />
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            {stopFirst && (
              <p role="status" className="flex-1 basis-52 text-sm text-fg-muted">
                {saving ? "Stopping the running reply…" : "Oxide is still answering your message."}
              </p>
            )}
            <button
              type="button"
              disabled={saving !== null}
              onClick={() => setEditing(false)}
              className="h-8 shrink-0 rounded-lg px-3 text-sm text-fg-muted hover:bg-hover disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canSave}
              onClick={() => void save()}
              className="h-8 shrink-0 rounded-lg bg-fg px-3 text-sm font-medium text-app disabled:opacity-40"
            >
              {stopFirst ? "Stop and answer this" : "Save"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex flex-col items-end gap-1">
      <MessageAttachments blocks={files} />
      {text && (
        <div className="max-w-[85%] select-text whitespace-pre-wrap break-words rounded-2xl bg-bubble px-4 py-2.5 text-md leading-6 text-fg">
          {text}
        </div>
      )}
      <div className="flex items-center gap-1">
        {versions && (
          <BranchNav versions={versions} onSelect={(i) => onSelectVersion(message, i)} />
        )}
        <Actions>
          <IconButton size="sm" label={copied ? "Copied" : "Copy"} onClick={() => copy(text)}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          </IconButton>
          <IconButton
            size="sm"
            label="Edit"
            onClick={() => {
              setDraft(text);
              setEditing(true);
            }}
          >
            <Pencil className="size-4" />
          </IconButton>
        </Actions>
      </div>
    </div>
  );
});

/** Thumbs up / down. Thumbs down asks (optionally) what went wrong. */
function FeedbackButtons({
  feedback,
  onRate,
}: {
  feedback: Feedback | null;
  onRate: (feedback: Feedback | null) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const rated = feedback?.rating ?? null;
  const rate = (rating: Rating, withNote: string | null = null) =>
    onRate({ rating, note: withNote, createdAt: Date.now() });

  return (
    <>
      <IconButton
        size="sm"
        label={rated === "good" ? "Remove rating" : "Good response"}
        aria-pressed={rated === "good"}
        active={rated === "good"}
        onClick={() => {
          setAsking(false);
          if (rated === "good") onRate(null);
          else rate("good");
        }}
      >
        <ThumbsUp className={cn("size-4", rated === "good" && "fill-current")} />
      </IconButton>
      <IconButton
        size="sm"
        label={rated === "bad" ? "Remove rating" : "Bad response"}
        aria-pressed={rated === "bad"}
        active={rated === "bad"}
        onClick={() => {
          if (rated === "bad") {
            setAsking(false);
            onRate(null);
          } else {
            rate("bad");
            setNote("");
            setAsking(true);
          }
        }}
      >
        <ThumbsDown className={cn("size-4", rated === "bad" && "fill-current")} />
      </IconButton>
      {asking && (
        <form
          aria-label="What went wrong"
          className="ox-pop absolute left-0 top-full z-10 mt-1 flex w-80 flex-col gap-2 rounded-xl border border-line bg-raised p-3 shadow-md"
          onSubmit={(e) => {
            e.preventDefault();
            rate("bad", note.trim() || null);
            setAsking(false);
          }}
        >
          <label className="text-sm text-fg-muted" htmlFor="feedback-note">
            What went wrong? (optional, stays on this computer)
          </label>
          <textarea
            id="feedback-note"
            autoFocus
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setAsking(false);
            }}
            className="w-full resize-none rounded-lg border border-line bg-app px-2.5 py-1.5 text-base outline-none focus:border-accent"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAsking(false)}
              className="h-8 rounded-lg px-3 text-sm text-fg-muted hover:bg-hover"
            >
              Skip
            </button>
            <button
              type="submit"
              className="h-8 rounded-lg bg-fg px-3 text-sm font-medium text-app"
            >
              Save
            </button>
          </div>
        </form>
      )}
    </>
  );
}

export const AssistantMessage = memo(function AssistantMessage({
  message,
  isLast,
  canRetry,
  versions,
  onSelectVersion,
  onRetry,
  onRate,
  compactions = [],
}: {
  message: Message;
  isLast: boolean;
  canRetry: boolean;
  versions: Versions | null;
  onSelectVersion: (message: Message, index: number) => void;
  onRetry: (message: Message) => void;
  onRate: (message: Message, feedback: Feedback | null) => void;
  /** Compactions made while this reply was written (shown after the step they follow). */
  compactions?: Compaction[];
}) {
  const [copied, copy] = useCopy();
  const note = stopNote(message);
  const text = messageText(message);
  const items = replySegments(message.content).flatMap((seg): TranscriptItem[] =>
    seg.kind === "tool"
      ? [
          seg,
          ...compactions
            .filter((c) => c.afterToolUseId === seg.call.id)
            .map((c) => ({ kind: "compaction" as const, compaction: c })),
        ]
      : [seg],
  );
  const entries = groupItems(items);
  return (
    <article aria-label="Reply" className="group flex flex-col gap-2">
      {entries.map((entry, i) => (
        <Entry key={entryKey(entry, i)} entry={entry} />
      ))}
      {note && (
        <p role="note" className="text-sm text-fg-subtle">
          {note}
        </p>
      )}
      <div className="relative flex items-center gap-1">
        {versions && (
          <BranchNav versions={versions} onSelect={(i) => onSelectVersion(message, i)} />
        )}
        <Actions visible={isLast || message.feedback !== null}>
          <IconButton
            size="sm"
            label={copied ? "Copied" : "Copy"}
            tooltip
            onClick={() => copy(text)}
          >
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          </IconButton>
          {canRetry && (
            <IconButton size="sm" label="Retry" onClick={() => onRetry(message)}>
              <RotateCcw className="size-4" />
            </IconButton>
          )}
          <FeedbackButtons
            feedback={message.feedback}
            onRate={(feedback) => onRate(message, feedback)}
          />
          {message.usage && (
            <UsageInfo
              usage={message.usage}
              model={message.model}
              stopReason={message.stopReason}
            />
          )}
        </Actions>
      </div>
    </article>
  );
});

function entryKey(entry: TranscriptEntry, i: number): string {
  switch (entry.kind) {
    case "group":
      return `g:${entry.key}`;
    case "outside":
      return `c:${entry.call.id}`;
    case "compaction":
      return `x:${entry.compaction.id}`;
    default:
      return `i:${i}`;
  }
}

/** One drawn piece of a reply: prose, thinking, a folded group, a call shown in full. */
function Entry({
  entry,
  live = false,
  streaming = false,
  startedAt,
}: {
  entry: TranscriptEntry;
  /** When the running reply started (its status line's timer). */
  startedAt?: number;
  /** The reply's running group (open, steps live). */
  live?: boolean;
  /** The prose is still arriving. */
  streaming?: boolean;
}) {
  switch (entry.kind) {
    case "text":
      return <Markdown text={entry.text} streaming={streaming} className="ox-prose select-text" />;
    case "thinking":
      // A thought still being written before any tool: the reply's status line.
      return entry.liveSince !== undefined && startedAt !== undefined ? (
        <LiveThought text={entry.text} startedAt={startedAt} />
      ) : (
        <ThinkingBlock
          thinking={{ seconds: entry.seconds, text: entry.text }}
          liveSince={entry.liveSince}
        />
      );
    case "compaction":
      return <CompactionDivider compaction={entry.compaction} />;
    case "note":
      return <ReadNote text={entry.text} attachments={entry.attachments} />;
    case "claimCheck":
      return <ClaimCheckBlock check={entry} />;
    case "outside":
      return <ToolCallBlock call={entry.call} />;
    case "group":
      return <ToolGroup steps={entry.steps} live={live} startedAt={startedAt} />;
  }
}

function WorkingDots() {
  return (
    <span aria-hidden className="inline-flex items-center gap-[3px] text-accent">
      <span className="ox-dot size-[5px] rounded-full bg-current" />
      <span className="ox-dot size-[5px] rounded-full bg-current" />
    </span>
  );
}

/** A short note under a reply that didn't end normally. */
function stopNote(m: Message): string | null {
  switch (m.stopReason) {
    case "stopped":
      return "Stopped.";
    case "error":
      return "This reply was cut off by an error.";
    case "maxTokens":
      return "The reply reached the output limit.";
    case "refusal":
      return "The model declined to answer.";
    case "contextFull":
      return "The conversation is too long for this model.";
    case "stepLimit":
      return "Stopped after the most tool steps a reply may take (Settings → Permissions).";
    case "toolUse":
      return "The model asked for a tool that couldn’t be run.";
    default:
      return messageText(m).trim() === "" &&
        !thinkingOf(m) &&
        !m.content.some((b) => b.type === "toolUse" || b.type === "serverToolUse")
        ? "No response."
        : null;
  }
}

/**
 * The reply being written in `conversationId`: live thinking, the text so far, tool calls,
 * a status line. It subscribes to the stream store itself, so the rest of the thread doesn't
 * re-render on every delta.
 */
export function LiveReplyView({ conversationId }: { conversationId: string }) {
  const live = useStreams((s) => s.live[conversationId]);
  if (!live) return null;
  const last = live.blocks[live.blocks.length - 1];
  // "Working" while nothing new is showing: before any output, after a tool finished, while
  // the conversation is summarized, and after a clearing or compaction note.
  const working =
    live.compacting ||
    last === undefined ||
    last.kind === "compaction" ||
    // The model is taking in a note the user added.
    last.kind === "note" ||
    (last.kind === "tool" && (last.call.status === "done" || last.call.status === "error"));
  const entries = groupItems(
    live.blocks.map((b): TranscriptItem => {
      if (b.kind !== "thinking") return b;
      return b.endedAt !== null
        ? {
            kind: "thinking",
            text: b.text,
            seconds: Math.max(1, Math.round((b.endedAt - b.startedAt) / 1000)),
          }
        : { kind: "thinking", text: b.text, seconds: 0, liveSince: b.startedAt };
    }),
  );
  return (
    <div aria-busy="true" aria-label="Reply in progress" className="flex flex-col gap-2">
      {entries.map((entry, i) => {
        const isLast = i === entries.length - 1;
        return (
          <Entry
            key={entryKey(entry, i)}
            entry={entry}
            live={isLast}
            streaming={isLast && last?.kind === "text"}
            startedAt={live.startedAt}
          />
        );
      })}
      {working && (live.compacting || entries.at(-1)?.kind !== "group") && (
        <WorkingLine
          startedAt={live.startedAt}
          label={live.compacting ? "Compacting the conversation" : "Working"}
        />
      )}
    </div>
  );
}

/**
 * Collapsed "Thought for Ns" line; expands to show the reasoning text. With `liveSince`, the
 * model is still thinking: the line counts up and the text grows.
 */
export function ThinkingBlock({
  thinking,
  liveSince,
}: {
  thinking: ThinkingInfo;
  liveSince?: number | undefined;
}) {
  const [open, setOpen] = useState(false);
  const live = liveSince !== undefined;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-2 rounded-md py-1 text-md text-fg-muted hover:text-fg"
      >
        {live ? (
          <WorkingDots />
        ) : (
          <span aria-hidden className="inline-flex items-center gap-[3px] text-accent">
            <span className="size-[5px] rounded-full bg-current opacity-80" />
            <span className="size-[5px] rounded-full bg-current opacity-50" />
          </span>
        )}
        {live ? (
          <>
            Thinking
            <Elapsed since={liveSince} />
          </>
        ) : (
          <>Thought for {thinking.seconds}s</>
        )}
        <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <div className="ml-[5px] mt-1 select-text whitespace-pre-wrap border-l-2 border-line pl-4 text-base leading-6 text-fg-muted">
          {thinking.text}
        </div>
      )}
    </div>
  );
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const secs = Math.max(0, Math.floor((now - since) / 1000));
  return <span className="tabular-nums text-fg-subtle">{secs}s</span>;
}

/**
 * Live status line while a reply is being generated and nothing else shows its progress: the
 * same spinner and clock (time since the reply started) as a running tool group's line.
 */
export function WorkingLine({
  startedAt,
  label = "Working",
}: {
  startedAt: number;
  label?: string;
}) {
  return (
    <div role="status" className="inline-flex items-center gap-2.5 py-1 text-md text-fg-muted">
      <Spinner thinking={false} />
      <StatusLabel label={label} />
      <Clock since={startedAt} />
    </div>
  );
}

/**
 * A thought being written before any tool: “Thinking”, then its newest finished sentence
 * (held a moment each), the reply's clock, and a chevron that shows the whole thought.
 */
function LiveThought({ text, startedAt }: { text: string; startedAt: number }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const sentence = latestSentence(text);
  const label = useSteadyLabel(sentence || t("toolsteps.thinking"), sentence !== "");
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex w-fit max-w-full items-center gap-2.5 rounded-md py-1 text-left text-md text-fg-muted hover:text-fg"
      >
        <Spinner thinking />
        <StatusLabel label={label} />
        <Clock since={startedAt} />
        <ChevronRight
          aria-hidden
          className={cn("size-4 shrink-0 transition-transform", open && "rotate-90")}
        />
      </button>
      {open && (
        <div className="ml-[5px] mt-1 select-text whitespace-pre-wrap border-l-2 border-line pl-4 text-base leading-6 text-fg-muted">
          {text}
        </div>
      )}
    </div>
  );
}
