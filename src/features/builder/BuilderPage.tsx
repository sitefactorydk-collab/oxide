import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  Code2,
  Download,
  Eye,
  GitBranch,
  History,
  Loader2,
  MoreHorizontal,
  Pencil,
  RotateCw,
  Save,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { commands, events, type AppDraft, type CheckpointChange } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import {
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/Menu";
import { AppIcon } from "@/features/apps/AppIcon";
import { GitHubPanel } from "@/features/github/GitHubPanel";
import { githubKeys, useGitHubStatus } from "@/features/github/queries";
import { useExportApp } from "@/features/apps/queries";
import { ChatView } from "@/features/chat/ChatPage";
import { useModels, useNewChatModel } from "@/features/models/queries";
import { errorMessage, unwrap } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { toast } from "@/lib/toast";
import { CodePane } from "./CodePane";
import { useDraftSource } from "./codeSource";
import { DetailsDialog } from "./DetailsDialog";
import { useAskChat } from "./fixWithAi";
import { PreviewPane } from "./PreviewPane";
import { ViewTabs } from "./ViewTabs";
import {
  builderKeys,
  fixMessage,
  useBuilderChat,
  useCheckpoints,
  useDiscardDraft,
  useDraft,
  useOpenBuilder,
  usePublishDraft,
  useRestoreCheckpoint,
} from "./queries";

const TABS = [
  ["preview", "Preview", Eye],
  ["code", "Code", Code2],
] as const;

/** The primary action (its own colours: mixing them with `headerButton`'s clashed). */
const primaryButton =
  "inline-flex h-8 items-center gap-1.5 rounded-lg bg-fg px-3 text-sm font-medium text-app hover:opacity-90 disabled:opacity-40 [&_svg]:size-4";

const headerButton =
  "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-sm text-fg hover:bg-hover disabled:opacity-40 [&_svg]:size-4";

/**
 * The Utility App builder (`/apps/:id/build`): a chat that builds the app on the left, and
 * the draft's Preview and Code on the right (Phase 21).
 */
export function BuilderPage() {
  const { id = "" } = useParams();
  const { data: models, isPending: modelsPending } = useModels();
  const [model] = useNewChatModel();
  const open = useOpenBuilder();
  const [opened, setOpened] = useState(false);
  const started = useRef("");

  // Opening makes the draft (from the saved app) and the chat the first time; after that it
  // only returns them.
  useEffect(() => {
    if (!id || !model || started.current === id) return;
    started.current = id;
    open.mutate(
      { id, model },
      { onSuccess: () => setOpened(true), onError: () => setOpened(false) },
    );
    // `open` is a stable mutation object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, model]);

  const noModels = !modelsPending && models.every((l) => l.models.length === 0) && !model;
  if (noModels) {
    return (
      <Centered>
        <p className="text-md text-fg">The builder needs a chat model.</p>
        <Link to="/settings/providers" className="text-accent hover:underline">
          Add one in Settings → Models → Providers
        </Link>
      </Centered>
    );
  }
  if (open.error) {
    return (
      <Centered>
        <p className="text-md text-fg">{errorMessage(open.error)}</p>
        <Link to="/studio/apps" className="text-accent hover:underline">
          Back to Utility Apps
        </Link>
      </Centered>
    );
  }
  if (!opened) {
    return (
      <Centered>
        <Loader2 className="size-5 animate-spin text-fg-subtle" aria-label="Opening the builder" />
      </Centered>
    );
  }
  return <Builder key={id} id={id} />;
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      {children}
    </div>
  );
}

function Builder({ id }: { id: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: draft, error } = useDraft(id);
  const cid = draft?.conversationId;
  const { data: chat } = useBuilderChat(cid);
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [details, setDetails] = useState(false);
  const [github, setGitHub] = useState(false);
  const filesKey = useFilesKey(draft);

  // The model changed files or a reply ended (with a checkpoint).
  useEffect(() => {
    let closed = false;
    const stops: Array<() => void> = [];
    const keep = (p: Promise<() => void>) =>
      p.then((u) => (closed ? u() : stops.push(u))).catch(() => {});
    keep(
      events.appDraftChanged.listen(({ payload }) => {
        if (payload.appId === id) void qc.invalidateQueries({ queryKey: builderKeys.draft(id) });
      }),
    );
    keep(
      events.chatStream.listen(({ payload }) => {
        if (payload.conversationId !== cid) return;
        const t = payload.event.type;
        if (t === "done" || t === "failed") {
          void qc.invalidateQueries({ queryKey: builderKeys.draft(id) });
          void qc.invalidateQueries({ queryKey: builderKeys.checkpoints(id) });
        }
      }),
    );
    return () => {
      closed = true;
      stops.forEach((s) => s());
    };
  }, [id, cid, qc]);

  const ask = useAskChat(cid);
  const fix = (error: string) => ask(fixMessage(error));

  if (error) {
    return (
      <Centered>
        <p className="text-md text-fg">{errorMessage(error)}</p>
        <Link to="/studio/apps" className="text-accent hover:underline">
          Back to Utility Apps
        </Link>
      </Centered>
    );
  }
  if (!draft || !chat) return <div className="flex-1" />;
  const m = draft.app.manifest;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <BuilderHeader
        draft={draft}
        github={github}
        onGitHub={() => setGitHub((g) => !g)}
        onDetails={() => setDetails(true)}
        onLeave={() => navigate(draft.published ? `/apps/${id}` : "/studio/apps")}
      />
      <div className="flex min-h-0 flex-1">
        <section
          aria-label="Builder chat"
          className="flex w-[min(440px,40%)] min-w-[320px] shrink-0 flex-col border-r border-line"
        >
          <ChatView
            id={chat.id}
            conversation={chat}
            embedded
            onModelChange={(model) =>
              void unwrap(commands.setConversationModel(chat.id, model))
                .then((c) => qc.setQueryData(builderKeys.chat(chat.id), c))
                .catch((e: unknown) => toast(errorMessage(e), "error"))
            }
            placeholder={<BuilderWelcome name={m.name} />}
          />
        </section>
        <section aria-label="App" className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
            <ViewTabs tabs={TABS} value={tab} onChange={setTab} />
            <span className="flex-1" />
            {tab === "preview" && (
              <IconButton
                size="sm"
                label="Reload the preview"
                onClick={() =>
                  void qc.invalidateQueries({ queryKey: builderKeys.draft(id) }).then(filesKey.bump)
                }
              >
                <RotateCw className="size-4" />
              </IconButton>
            )}
          </div>
          <div className="relative flex min-h-0 flex-1">
            {/* The preview stays mounted (and laid out) behind Code, so the builder's model can
                check it and take screenshots while the user reads code. */}
            <div
              role="tabpanel"
              aria-label="Preview"
              className={cn("absolute inset-0 flex flex-col", tab !== "preview" && "invisible")}
            >
              <PreviewPane draft={draft} filesKey={filesKey.value} onFixError={fix} />
            </div>
            {tab === "code" && (
              <div role="tabpanel" aria-label="Code" className="absolute inset-0 flex bg-app">
                <DraftCode draft={draft} />
              </div>
            )}
          </div>
        </section>
        {github && (
          <GitHubPanel
            appId={id}
            appName={m.name}
            description={m.description ?? ""}
            onClose={() => setGitHub(false)}
          />
        )}
      </div>
      <DetailsDialog draft={draft} open={details} onOpenChange={setDetails} />
    </div>
  );
}

function DraftCode({ draft }: { draft: AppDraft }) {
  return <CodePane source={useDraftSource(draft)} />;
}

/** A counter that goes up (after a short pause) whenever the draft's files change. */
function useFilesKey(draft: AppDraft | undefined) {
  const [value, setValue] = useState(0);
  const files = draft?.files;
  const first = useRef(true);
  useEffect(() => {
    if (!files) return;
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => setValue((v) => v + 1), 300);
    return () => clearTimeout(t);
  }, [files]);
  return useMemo(() => ({ value, bump: () => setValue((v) => v + 1) }), [value]);
}

function BuilderWelcome({ name }: { name: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-dashed border-line-strong p-4 text-base text-fg-muted">
      <p className="font-medium text-fg">Build {name} with AI</p>
      <p>
        Describe the app you want, or what to change. The builder writes the code; the Preview
        updates as it works, and every step is saved as a checkpoint you can go back to.
      </p>
      <p className="text-sm text-fg-subtle">
        Try: “An app that turns a pasted CSV into a chart and lets me download it as PNG.”
      </p>
    </div>
  );
}

function BuilderHeader({
  draft,
  github,
  onGitHub,
  onDetails,
  onLeave,
}: {
  draft: AppDraft;
  github: boolean;
  onGitHub: () => void;
  onDetails: () => void;
  onLeave: () => void;
}) {
  const navigate = useNavigate();
  const m = draft.app.manifest;
  const publish = usePublishDraft(m.id);
  const discard = useDiscardDraft();
  const exportApp = useExportApp();
  const status = !draft.published ? "Draft" : draft.unsaved ? "Unsaved changes" : "Saved";

  return (
    <header className="flex items-center gap-3 border-b border-line px-3 py-2">
      <IconButton label="Close the builder" onClick={onLeave}>
        <ArrowLeft className="size-4" />
      </IconButton>
      <AppIcon icon={m.icon ?? "sparkles"} className="size-8" />
      <button
        type="button"
        onClick={onDetails}
        aria-label="App details"
        className="group flex min-w-0 flex-1 flex-col items-start text-left"
      >
        <span className="flex max-w-full items-center gap-1.5 text-md font-medium text-fg">
          <span className="truncate">{m.name}</span>
          <Pencil className="size-3.5 shrink-0 text-fg-subtle opacity-0 group-hover:opacity-100" />
        </span>
        <span className="truncate text-sm text-fg-subtle">
          Builder · {m.category} ·{" "}
          <span className={cn(status !== "Saved" && "text-accent")}>{status}</span>
        </span>
      </button>
      <GitHubButton draft={draft} open={github} onToggle={onGitHub} />
      <CheckpointsMenu id={m.id} />
      {draft.published && !draft.unsaved ? (
        <span
          role="status"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm text-fg-muted [&_svg]:size-4"
        >
          <Check /> Saved
        </span>
      ) : (
        <button
          type="button"
          className={primaryButton}
          disabled={publish.isPending || Boolean(draft.app.problem)}
          title={draft.app.problem ? `The app can't run: ${draft.app.problem}` : undefined}
          onClick={() =>
            publish.mutate(undefined, {
              onSuccess: (app) =>
                toast(
                  draft.published
                    ? `Saved ${app.manifest.name}.`
                    : `Saved ${app.manifest.name} to Utility Apps.`,
                ),
              onError: (e) => toast(errorMessage(e), "error"),
            })
          }
        >
          <Save />
          Save to Utility Apps
        </button>
      )}
      <MenuRoot>
        <MenuTrigger asChild>
          <IconButton label="More" tooltip={false}>
            <MoreHorizontal className="size-4" />
          </IconButton>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem onSelect={onDetails}>
            <Pencil /> Name, icon and category…
          </MenuItem>
          <MenuItem
            disabled={!draft.published}
            onSelect={() =>
              exportApp.mutate(m.id, {
                onSuccess: (path) => path && toast(`Exported the saved app to ${path}.`),
                onError: (e) => toast(errorMessage(e), "error"),
              })
            }
          >
            <Download /> Export saved app
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            danger
            disabled={draft.published && !draft.unsaved}
            onSelect={() =>
              discard.mutate(m.id, {
                onSuccess: () => {
                  toast(draft.published ? "Changes discarded." : "Draft deleted.");
                  navigate(draft.published ? `/apps/${m.id}` : "/studio/apps");
                },
                onError: (e) => toast(errorMessage(e), "error"),
              })
            }
          >
            <Trash2 /> {draft.published ? "Discard unsaved changes" : "Delete draft"}
          </MenuItem>
        </MenuContent>
      </MenuRoot>
    </header>
  );
}

/**
 * The header's **GitHub** button (Phase 29), with a dot when the app is linked and has
 * changes to push (worked out without asking GitHub).
 */
function GitHubButton({
  draft,
  open,
  onToggle,
}: {
  draft: AppDraft;
  open: boolean;
  onToggle: () => void;
}) {
  const qc = useQueryClient();
  const id = draft.app.manifest.id;
  const { data } = useGitHubStatus(id, false);
  // The draft's files changed: what there is to push may have too.
  useEffect(() => {
    void qc.invalidateQueries({ queryKey: githubKeys.status(id, false) });
  }, [draft.files, id, qc]);
  const dot = Boolean(data?.link) && (data?.changes.length ?? 0) > 0;
  return (
    <button
      type="button"
      className={cn(headerButton, open && "bg-active")}
      aria-pressed={open}
      aria-label={dot ? "GitHub: changes to push" : "GitHub"}
      onClick={onToggle}
    >
      <GitBranch />
      GitHub
      {dot && (
        <span aria-hidden data-testid="github-dot" className="size-2 rounded-full bg-accent" />
      )}
    </button>
  );
}

/** What a checkpoint changed: “App.tsx +3 −1 · chart.ts new”, at most three files. */
function CheckpointChanges({ changes }: { changes: CheckpointChange[] }) {
  if (changes.length === 0) return null;
  const shown = changes.slice(0, 3);
  return (
    <span
      aria-label="Changed files"
      className="mt-0.5 flex flex-wrap gap-x-2 font-mono text-[11px] text-fg-subtle"
    >
      {shown.map((ch) => (
        <span key={ch.path} className="inline-flex min-w-0 gap-1">
          <span className="max-w-40 truncate">{ch.path}</span>
          {ch.kind === "deleted" ? (
            <span className="text-danger">deleted</span>
          ) : (
            <>
              {ch.kind === "added" && <span>new</span>}
              {ch.added > 0 && <span className="text-success">+{ch.added}</span>}
              {ch.removed > 0 && <span className="text-danger">−{ch.removed}</span>}
            </>
          )}
        </span>
      ))}
      {changes.length > shown.length && <span>+{changes.length - shown.length} more</span>}
    </span>
  );
}

function CheckpointsMenu({ id }: { id: string }) {
  const { data: checkpoints } = useCheckpoints(id);
  const restore = useRestoreCheckpoint(id);
  const list = checkpoints ?? [];
  return (
    <MenuRoot>
      <MenuTrigger asChild>
        <button type="button" className={headerButton} aria-label="Checkpoints">
          <History />
          Checkpoints
          {list.length > 0 && <span className="text-fg-subtle">{list.length}</span>}
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="max-h-[60vh] w-80 overflow-y-auto">
        <MenuLabel>Restore a version (the current one is kept)</MenuLabel>
        {list.length === 0 && (
          <p className="px-2.5 py-2 text-sm text-fg-muted">No checkpoints yet.</p>
        )}
        {list.map((c, i) => (
          <MenuItem
            key={c.id}
            disabled={restore.isPending}
            onSelect={() =>
              restore.mutate(c.id, {
                onSuccess: () => toast(`Restored “${c.label}”.`),
                onError: (e) => toast(errorMessage(e), "error"),
              })
            }
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{c.label}</span>
              <span className="text-xs text-fg-subtle">
                {i === 0 ? "Latest · " : ""}
                {formatRelative(c.createdAt)} · {c.files} files
              </span>
              <CheckpointChanges changes={c.changes ?? []} />
            </span>
          </MenuItem>
        ))}
      </MenuContent>
    </MenuRoot>
  );
}
