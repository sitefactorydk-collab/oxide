import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { Conversation, Project } from "@/bindings";
import { InlineRename } from "@/components/InlineRename";
import { ChatRowMenu } from "@/features/chat/ChatRowMenu";
import {
  useConversations,
  useDeleteConversation,
  useRenameConversation,
  useStartConversation,
} from "@/features/chats/queries";
import { Composer } from "@/features/composer/Composer";
import { useGenerateOptions } from "@/features/composer/options";
import { useNewChatModel } from "@/features/models/queries";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { ProjectSide } from "./ProjectSide";
import { patchOf, useProject, useUpdateProject } from "./queries";

export function ProjectPage() {
  const { id = "" } = useParams();
  const { project, isPending } = useProject(id);
  const { data: conversations } = useConversations();
  const start = useStartConversation();
  const [modelId, setModelId] = useNewChatModel();
  const options = useGenerateOptions();
  const navigate = useNavigate();
  const [draft, setDraft] = useState("");

  if (isPending) return <div className="flex-1" />;

  if (!project) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <p className="font-serif text-2xl text-fg">Project not found</p>
        <Link to="/projects" className="text-accent hover:underline">
          Back to projects
        </Link>
      </div>
    );
  }

  const chats = conversations.filter((c) => c.projectId === project.id);

  return (
    // Two columns by the page's own width: the sidebar can be wide, narrow or hidden.
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-project grid-cols-1 px-6 pb-10 pt-5 @4xl:grid-cols-[minmax(0,1fr)_320px] @4xl:grid-rows-[auto_auto_1fr] @4xl:gap-x-16">
        <header className="mb-[30px] min-w-0">
          <h1 className="font-serif text-2xl font-normal tracking-tight text-fg">{project.name}</h1>
          {project.description && (
            <p className="mt-1 text-md text-fg-muted">{project.description}</p>
          )}
          {project.archived && <ArchivedBanner project={project} />}
        </header>
        <div className="min-w-0 @4xl:col-start-1">
          <Composer
            variant="home"
            value={draft}
            onChange={setDraft}
            placeholder={`Start a chat in ${project.name}…`}
            projectId={project.id}
            modelId={modelId}
            onModelChange={setModelId}
            onSubmit={(text, attachments) => {
              start.mutate(
                {
                  input: {
                    text: text.trim(),
                    model: modelId,
                    projectId: project.id,
                    attachments,
                  },
                  options,
                },
                {
                  onSuccess: (c) => {
                    setDraft("");
                    navigate(`/chat/${c.id}`);
                  },
                },
              );
            }}
          />
          {start.error && (
            <p role="alert" className="mt-3 text-danger">
              Couldn’t start the chat: {errorMessage(start.error)}
            </p>
          )}
        </div>
        {/* In one column between the text box and Recents; in two beside them. */}
        <aside
          aria-label="About this project"
          className="mt-6 min-w-0 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-2 @4xl:mt-[5px]"
        >
          <ProjectSide project={project} />
        </aside>
        <div className="mt-8 min-w-0 @4xl:col-start-1">
          <h2 className="mb-1 text-sm font-medium text-fg-subtle">Recents</h2>
          <ul aria-label="Chats in this project" className="divide-y divide-line">
            {chats.map((c) => (
              <ProjectChatRow key={c.id} convo={c} />
            ))}
            {chats.length === 0 && (
              <li className="py-6 text-center text-fg-muted">No chats yet. Start one above.</li>
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}

function ArchivedBanner({ project }: { project: Project }) {
  const update = useUpdateProject();
  return (
    <div
      role="status"
      className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-sunken px-4 py-3 text-base text-fg-muted"
    >
      <span>
        This project is archived. Its chats still work; it’s hidden from the project list.
      </span>
      <button
        type="button"
        onClick={() => update.mutate({ id: project.id, patch: patchOf({ archived: false }) })}
        className="h-8 shrink-0 rounded-lg border border-line px-3 text-sm text-fg hover:bg-hover"
      >
        Unarchive
      </button>
    </div>
  );
}

/** A chat on the project page: its title and last activity, with its ⋯ menu on hover. */
function ProjectChatRow({ convo }: { convo: Conversation }) {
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
  return (
    <li className="group relative h-[53px]">
      <Link
        to={`/chat/${convo.id}`}
        className={cn(
          "-mx-3 flex h-full items-center justify-between gap-4 rounded-lg px-3 hover:bg-hover",
          menuOpen && "bg-hover",
        )}
      >
        <span className="truncate text-md text-fg">{convo.title}</span>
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
        className="absolute right-0 top-1/2 -translate-y-1/2"
      />
    </li>
  );
}
