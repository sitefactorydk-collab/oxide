import {
  Archive,
  ArchiveRestore,
  Check,
  FolderInput,
  Pin,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { Conversation } from "@/bindings";
import { InlineRename } from "@/components/InlineRename";
import { PrimaryButton } from "@/components/PageHeader";
import { IconButton } from "@/components/ui/IconButton";
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import { ChatRowMenu } from "@/features/chat/ChatRowMenu";
import { ConfirmDialog } from "@/features/projects/ProjectDialogs";
import { useProjects, useSetConversationProject } from "@/features/projects/queries";
import { ChatStatus } from "@/features/sidebar/ChatRow";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { toast } from "@/lib/toast";
import { useDebounced } from "@/lib/useDebounced";
import {
  useArchiveConversation,
  useConversations,
  useDeleteConversation,
  usePinConversation,
  useRenameConversation,
  useSearch,
} from "./queries";

type Surface = "active" | "archived";

/**
 * Every chat, project chats included: Active and Archived tabs, search over titles and text,
 * and Select for acting on several chats at once.
 */
export function RecentsPage() {
  const { data: conversations, isPending } = useConversations();
  const [params, setParams] = useSearchParams();
  const surface: Surface = params.get("surface") === "archived" ? "archived" : "active";
  const navigate = useNavigate();
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim(), 150);
  const search = useSearch(query, 200);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const list = useMemo<Conversation[]>(() => {
    const inTab = (c: Conversation) => c.archived === (surface === "archived");
    if (!query) return conversations.filter(inTab);
    // Search hits, read back from the list so they show current titles and states.
    const byId = new Map(conversations.map((c) => [c.id, c]));
    return (search.data ?? [])
      .map((h) => byId.get(h.conversation.id))
      .filter((c): c is Conversation => c !== undefined && inTab(c));
  }, [conversations, query, search.data, surface]);

  const setSurface = (s: Surface) => {
    setParams(s === "archived" ? { surface: "archived" } : {});
    setSelected(new Set());
  };
  const toggle = (id: string) =>
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const startSelecting = (id?: string) => {
    setSelecting(true);
    setSelected(new Set(id ? [id] : []));
  };
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };
  const chosen = list.filter((c) => selected.has(c.id));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-thread px-6 py-10">
        <h1 className="mb-4 font-serif text-2xl font-normal tracking-tight text-fg">Recents</h1>
        <div className="mb-4 flex min-h-9 items-center justify-between gap-3">
          {selecting ? (
            <SelectionBar
              chosen={chosen}
              all={list}
              surface={surface}
              onSelectAll={() =>
                setSelected(
                  chosen.length === list.length ? new Set() : new Set(list.map((c) => c.id)),
                )
              }
              onDone={stopSelecting}
            />
          ) : (
            <>
              <div role="tablist" aria-label="Chats" className="flex items-center gap-4">
                <Tab current={surface === "active"} onClick={() => setSurface("active")}>
                  Active
                </Tab>
                <Tab current={surface === "archived"} onClick={() => setSurface("archived")}>
                  Archived
                </Tab>
              </div>
              <div className="flex items-center gap-1.5">
                {searching ? (
                  <div className="flex h-9 w-72 items-center gap-2 rounded-lg border border-accent bg-raised px-2.5">
                    <Search className="size-4 shrink-0 text-fg-muted" />
                    <input
                      autoFocus
                      type="search"
                      aria-label="Search recents"
                      placeholder="Search recents…"
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setQ("");
                          setSearching(false);
                        }
                      }}
                      className="min-w-0 flex-1 bg-transparent text-md text-fg outline-none placeholder:text-fg-subtle"
                    />
                    <IconButton
                      size="sm"
                      label="Close search"
                      onClick={() => {
                        setQ("");
                        setSearching(false);
                      }}
                    >
                      <X className="size-4" />
                    </IconButton>
                  </div>
                ) : (
                  <IconButton label="Search recents" onClick={() => setSearching(true)}>
                    <Search className="size-[18px]" />
                  </IconButton>
                )}
                <button
                  type="button"
                  onClick={() => startSelecting()}
                  disabled={list.length === 0}
                  className="h-9 rounded-lg bg-sunken px-3 text-base text-fg hover:bg-hover disabled:opacity-40"
                >
                  Select
                </button>
                <PrimaryButton onClick={() => navigate("/new")}>
                  <Plus />
                  New chat
                </PrimaryButton>
              </div>
            </>
          )}
        </div>
        <ul aria-label="Chats" className="divide-y divide-line">
          {list.map((c) => (
            <RecentRow
              key={c.id}
              convo={c}
              selecting={selecting}
              selected={selected.has(c.id)}
              onToggle={() => toggle(c.id)}
              onStartSelecting={() => startSelecting(c.id)}
            />
          ))}
        </ul>
        {!isPending && list.length === 0 && (
          <p className="py-10 text-center text-fg-muted">
            {query
              ? "No matching chats."
              : surface === "archived"
                ? "Nothing archived yet."
                : "No chats yet."}
          </p>
        )}
      </div>
    </div>
  );
}

function Tab({
  current,
  onClick,
  children,
}: {
  current: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={current}
      onClick={onClick}
      className={cn(
        "border-b-2 pb-1 text-base transition-colors",
        current ? "border-fg text-fg" : "border-transparent text-fg-muted hover:text-fg",
      )}
    >
      {children}
    </button>
  );
}

/** A chat on the Recents page: its title, state and last activity, or a checkbox when selecting. */
function RecentRow({
  convo,
  selecting,
  selected,
  onToggle,
  onStartSelecting,
}: {
  convo: Conversation;
  selecting: boolean;
  selected: boolean;
  onToggle: () => void;
  onStartSelecting: () => void;
}) {
  const rename = useRenameConversation();
  const remove = useDeleteConversation();
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  if (renaming) {
    return (
      <li className="py-1.5">
        <InlineRename
          value={convo.title}
          className="h-9 w-full"
          onCommit={(t) => {
            rename.mutate({ id: convo.id, title: t });
            setRenaming(false);
          }}
          onCancel={() => setRenaming(false)}
        />
      </li>
    );
  }

  const row = "-mx-3 flex items-center gap-3 rounded-lg px-3 py-3 hover:bg-hover";
  if (selecting) {
    return (
      <li>
        <label className={cn(row, "cursor-default", selected && "bg-hover")}>
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggle}
            aria-label={`Select ${convo.title}`}
            className="size-4 accent-[var(--ox-accent)]"
          />
          <span className="min-w-0 flex-1 truncate text-md text-fg">{convo.title}</span>
          <span className="shrink-0 text-sm text-fg-subtle">{formatRelative(convo.updatedAt)}</span>
        </label>
      </li>
    );
  }

  return (
    <li className="group relative">
      <Link to={`/chat/${convo.id}`} className={cn(row, menuOpen && "bg-hover")}>
        <span className="min-w-0 flex-1 truncate text-md text-fg">{convo.title}</span>
        <ChatStatus id={convo.id} hideOnHover={false} />
        <span
          className={cn(
            "shrink-0 text-sm text-fg-subtle group-hover:invisible",
            menuOpen && "invisible",
          )}
        >
          {formatRelative(convo.updatedAt)}
        </span>
      </Link>
      <ChatRowMenu
        conversation={convo}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        onRename={() => setRenaming(true)}
        onDelete={() => remove.mutate(convo.id)}
        onSelect={onStartSelecting}
        className="absolute right-0 top-1/2 -translate-y-1/2"
      />
    </li>
  );
}

/** "N selected", Select all, and what can be done to the selected chats. */
function SelectionBar({
  chosen,
  all,
  surface,
  onSelectAll,
  onDone,
}: {
  chosen: Conversation[];
  all: Conversation[];
  surface: Surface;
  onSelectAll: () => void;
  onDone: () => void;
}) {
  const pin = usePinConversation();
  const archive = useArchiveConversation();
  const move = useSetConversationProject();
  const remove = useDeleteConversation();
  const { data: projects } = useProjects();
  const [confirming, setConfirming] = useState(false);
  const none = chosen.length === 0;
  const allPinned = !none && chosen.every((c) => c.pinOrder !== null);

  const each = (run: (c: Conversation) => Promise<unknown>, done: string) => {
    Promise.all(chosen.map(run))
      .then(() => toast(done))
      .catch((e: unknown) => toast(errorMessage(e), "error"));
    onDone();
  };
  const count = (n: number) => `${n} ${n === 1 ? "chat" : "chats"}`;

  return (
    <>
      <span className="text-base text-fg-muted">{chosen.length} selected</span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onSelectAll}
          className="h-8 rounded-lg bg-sunken px-3 text-base text-fg hover:bg-hover"
        >
          {chosen.length === all.length && all.length > 0 ? "Deselect all" : "Select all"}
        </button>
        <span className="mx-1 h-5 w-px bg-line" />
        <IconButton
          label={allPinned ? "Unpin" : "Pin"}
          disabled={none}
          onClick={() =>
            each(
              (c) => pin.mutateAsync({ id: c.id, pinned: !allPinned }),
              `${allPinned ? "Unpinned" : "Pinned"} ${count(chosen.length)}`,
            )
          }
        >
          <Pin className={cn("size-4", allPinned && "fill-current")} />
        </IconButton>
        <MenuRoot>
          <Tooltip label="Change project">
            <MenuTrigger asChild disabled={none}>
              <button
                type="button"
                aria-label="Change project"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg disabled:opacity-40"
              >
                <FolderInput className="size-4" />
              </button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent align="end">
            {projects.filter((p) => !p.archived).length === 0 && (
              <MenuItem disabled>No projects yet</MenuItem>
            )}
            {projects
              .filter((p) => !p.archived)
              .map((p) => (
                <MenuItem
                  key={p.id}
                  onSelect={() =>
                    each(
                      (c) => move.mutateAsync({ id: c.id, projectId: p.id }),
                      `Moved ${count(chosen.length)} to ${p.name}`,
                    )
                  }
                >
                  {chosen.every((c) => c.projectId === p.id) ? (
                    <Check />
                  ) : (
                    <span className="size-4" />
                  )}
                  <span className="truncate">{p.name}</span>
                </MenuItem>
              ))}
          </MenuContent>
        </MenuRoot>
        <IconButton
          label={surface === "archived" ? "Unarchive" : "Archive"}
          disabled={none}
          onClick={() =>
            each(
              (c) => archive.mutateAsync({ id: c.id, archived: surface !== "archived" }),
              `${surface === "archived" ? "Unarchived" : "Archived"} ${count(chosen.length)}`,
            )
          }
        >
          {surface === "archived" ? (
            <ArchiveRestore className="size-4" />
          ) : (
            <Archive className="size-4" />
          )}
        </IconButton>
        <IconButton label="Delete" disabled={none} onClick={() => setConfirming(true)}>
          <Trash2 className="size-4" />
        </IconButton>
        <span className="mx-1 h-5 w-px bg-line" />
        <IconButton label="Exit selection" onClick={onDone}>
          <X className="size-4" />
        </IconButton>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Delete ${count(chosen.length)}?`}
        body="They are deleted with all their messages and files. This can’t be undone."
        confirmLabel="Delete"
        onConfirm={() => each((c) => remove.mutateAsync(c.id), `Deleted ${count(chosen.length)}`)}
      />
    </>
  );
}
