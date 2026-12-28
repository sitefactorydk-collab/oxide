import { ListChecks } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import type { ArtifactSummary } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { useArtifacts } from "@/features/artifacts/queries";
import { useConversations } from "@/features/chats/queries";
import { useProjects } from "@/features/projects/queries";
import { errorMessage } from "@/lib/api";
import { ChatLine } from "./ChatLine";
import { Empty, FilterMenu, NewButton, Toolbar } from "./controls";
import { useFilterParam } from "./hooks";
import { STATUS_OPTIONS, artifactsByChat, hasStatus, updatedText } from "./lists";
import { SelectionBar } from "./SelectionBar";
import { useFoundChats } from "./useFoundChats";

type ChatType = "all" | "project" | "loose" | "artifacts";

const TYPES: ReadonlyArray<readonly [ChatType, string]> = [
  ["all", "All chats"],
  ["project", "In a project"],
  ["loose", "Without a project"],
  ["artifacts", "With artifacts"],
];

const NONE: ArtifactSummary[] = [];

/** Every chat, project chats included, with Select for acting on several at once. */
export function ChatsTab({ query }: { query: string }) {
  const { isPending, error } = useConversations();
  const found = useFoundChats(query);
  const { data: projects } = useProjects();
  const { data: artifacts } = useArtifacts();
  const [status, setStatus] = useFilterParam("status", STATUS_OPTIONS, "active");
  const [type, setType] = useFilterParam("type", TYPES, "all");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const navigate = useNavigate();

  const byChat = useMemo(() => artifactsByChat(artifacts ?? NONE), [artifacts]);
  const list = found.filter(
    (c) =>
      hasStatus(c.archived, status) &&
      (type === "all" ||
        (type === "artifacts"
          ? byChat.has(c.id)
          : (c.projectId !== null) === (type === "project"))),
  );
  const chosen = list.filter((c) => selected.has(c.id));

  const toggle = (id: string) =>
    setSelected((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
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

  return (
    <>
      <Toolbar>
        {selecting ? (
          <SelectionBar
            chosen={chosen}
            all={list}
            onSelectAll={() =>
              setSelected(
                chosen.length === list.length ? new Set() : new Set(list.map((c) => c.id)),
              )
            }
            onDone={stopSelecting}
          />
        ) : (
          <>
            <IconButton
              size="sm"
              label="Select"
              disabled={list.length === 0}
              onClick={() => startSelecting()}
            >
              <ListChecks className="size-4" />
            </IconButton>
            <FilterMenu
              label="Type"
              value={type}
              options={TYPES}
              onChange={setType}
              showsLabelFor="all"
            />
            <FilterMenu
              label="Status"
              value={status}
              options={STATUS_OPTIONS}
              onChange={setStatus}
            />
            <NewButton onClick={() => navigate("/new")} />
          </>
        )}
      </Toolbar>
      {error && (
        <p role="alert" className="text-danger">
          Couldn’t load the chats: {errorMessage(error)}
        </p>
      )}
      <ul aria-label="Chats" className="-mt-3 divide-y divide-line">
        {list.map((c) => (
          <ChatLine
            key={c.id}
            convo={c}
            meta={updatedText(c.updatedAt)}
            project={projects.find((p) => p.id === c.projectId)?.name}
            artifacts={byChat.get(c.id)}
            selection={
              selecting ? { selected: selected.has(c.id), onToggle: () => toggle(c.id) } : undefined
            }
            onStartSelecting={() => startSelecting(c.id)}
          />
        ))}
      </ul>
      {!isPending && !error && list.length === 0 && (
        <Empty>
          {query || type !== "all"
            ? "No matching chats."
            : status === "archived"
              ? "Nothing archived yet."
              : "No chats yet."}
        </Empty>
      )}
    </>
  );
}
