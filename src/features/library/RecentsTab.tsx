import { CalendarClock, FolderPlus, MessageSquarePlus } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { kindLine } from "@/features/artifacts/kinds";
import { useArtifacts } from "@/features/artifacts/queries";
import { useConversations } from "@/features/chats/queries";
import { NewProjectDialog } from "@/features/projects/NewProjectDialog";
import { useProjects } from "@/features/projects/queries";
import { TaskDialog } from "@/features/scheduled/TaskDialog";
import { errorMessage } from "@/lib/api";
import { ArtifactLine } from "./ArtifactLine";
import { ChatLine } from "./ChatLine";
import { Empty, FilterMenu, NewMenu, Toolbar } from "./controls";
import { useDraftChat, useFilterParam } from "./hooks";
import {
  STATUS_OPTIONS,
  groupByDay,
  hasStatus,
  matchesArtifact,
  mergeRecents,
  timeInDay,
} from "./lists";
import { TILES } from "./make";
import { useFoundChats } from "./useFoundChats";

/** Rows shown at first, and added by each "Show more". */
const PAGE = 50;

/** Chats and artifacts together, newest first, one group per day. */
export function RecentsTab({ query }: { query: string }) {
  const { data: all, isPending, error } = useConversations();
  const chats = useFoundChats(query);
  const artifacts = useArtifacts();
  const { data: projects } = useProjects();
  const [status, setStatus] = useFilterParam("status", STATUS_OPTIONS, "active");
  const [shown, setShown] = useState(PAGE);
  const now = Date.now();

  const items = useMemo(() => {
    const archived = new Map(all.map((c) => [c.id, c.archived]));
    return mergeRecents(
      chats.filter((c) => hasStatus(c.archived, status)),
      // An artifact goes with its chat: archived when the chat is, and left out when the list
      // leaves the chat out (a benchmark run's).
      (artifacts.data ?? []).filter((r) => {
        const chat = archived.get(r.artifact.conversationId);
        return chat !== undefined && hasStatus(chat, status) && matchesArtifact(r, query);
      }),
    );
  }, [all, chats, artifacts.data, status, query]);
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name;
  const failed = error ?? artifacts.error;

  return (
    <>
      <Toolbar>
        <FilterMenu label="Status" value={status} options={STATUS_OPTIONS} onChange={setStatus} />
        <NewAnything />
      </Toolbar>
      {failed && (
        <p role="alert" className="text-danger">
          Couldn’t load everything: {errorMessage(failed)}
        </p>
      )}
      {groupByDay(items.slice(0, shown), now).map((g) => (
        <section key={g.label} aria-label={g.label} className="mb-6">
          <h2 className="mb-1.5 text-sm font-medium text-fg-muted">{g.label}</h2>
          <ul>
            {g.items.map((item) =>
              item.kind === "chat" ? (
                <ChatLine
                  key={item.key}
                  convo={item.chat}
                  meta={timeInDay(item.at, now)}
                  project={projectName(item.chat.projectId)}
                />
              ) : (
                <ArtifactLine
                  key={item.key}
                  summary={item.summary}
                  meta={`${kindLine(item.summary.artifact.kind, item.summary.artifact.language)} · ${timeInDay(item.at, now)}`}
                />
              ),
            )}
          </ul>
        </section>
      ))}
      {items.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="h-8 rounded-lg bg-sunken px-3 text-base text-fg hover:bg-hover"
        >
          Show more
        </button>
      )}
      {!isPending && !artifacts.isPending && items.length === 0 && (
        <Empty>
          {query
            ? "Nothing in your chats or artifacts matches."
            : status === "archived"
              ? "Nothing archived yet."
              : "Your chats and what you make in them show up here."}
        </Empty>
      )}
    </>
  );
}

/** The New menu of this tab: a chat, a project, a task, or something to make. */
function NewAnything() {
  const navigate = useNavigate();
  const draft = useDraftChat();
  const [dialog, setDialog] = useState<"project" | "task" | null>(null);
  const close = (open: boolean) => {
    if (!open) setDialog(null);
  };
  return (
    <>
      <NewMenu>
        <MenuItem onSelect={() => navigate("/new")}>
          <MessageSquarePlus />
          Chat
        </MenuItem>
        <MenuItem onSelect={() => setDialog("project")}>
          <FolderPlus />
          Project
        </MenuItem>
        <MenuItem onSelect={() => setDialog("task")}>
          <CalendarClock />
          Scheduled task
        </MenuItem>
        <MenuSeparator />
        {TILES.map((x) => (
          <MenuItem key={x.id} onSelect={() => draft(x.prompt)}>
            <x.icon />
            {x.label}
          </MenuItem>
        ))}
      </NewMenu>
      <NewProjectDialog open={dialog === "project"} onOpenChange={close} />
      <TaskDialog
        open={dialog === "task"}
        onOpenChange={close}
        onSaved={(t) => navigate(`/scheduled/${t.id}`)}
      />
    </>
  );
}
