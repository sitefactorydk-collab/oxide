import { FolderClosed } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { ArtifactSummary, Conversation } from "@/bindings";
import { InlineRename } from "@/components/InlineRename";
import { ChatRowMenu } from "@/features/chat/ChatRowMenu";
import { useDeleteConversation, useRenameConversation } from "@/features/chats/queries";
import { ChatStatus } from "@/features/sidebar/ChatRow";
import { cn } from "@/lib/cn";
import { ArtifactThumb } from "./ArtifactThumb";
import { coverClass, lineClass } from "./styles";

/** Two lines of text: the title, and what is known about it. */
export function LineText({
  title,
  meta,
  project,
}: {
  title: string;
  meta: string;
  project?: string;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-md text-fg">{title}</span>
      <span className="flex min-w-0 items-center gap-1 text-sm text-fg-muted">
        <span className="shrink-0">{meta}</span>
        {project && (
          <>
            <span aria-hidden>·</span>
            <FolderClosed aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{project}</span>
          </>
        )}
      </span>
    </span>
  );
}

/**
 * A chat in the library: its title, when it was last used and its project, a picture of its
 * newest artifact, and the ⋯ menu on hover. While selecting it is a checkbox.
 */
export function ChatLine({
  convo,
  meta,
  project,
  artifacts = [],
  selection,
  onStartSelecting,
}: {
  convo: Conversation;
  meta: string;
  project?: string;
  artifacts?: ArtifactSummary[];
  selection?: { selected: boolean; onToggle: () => void };
  onStartSelecting?: () => void;
}) {
  const rename = useRenameConversation();
  const remove = useDeleteConversation();
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  if (renaming) {
    return (
      <li className="flex h-[67px] items-center">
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

  const text = <LineText title={convo.title} meta={meta} project={project} />;
  const newest = artifacts[0];
  const pictures = newest && (
    <span className="flex shrink-0 items-center gap-3">
      {artifacts.length > 1 && (
        <span
          className="text-sm text-fg-muted"
          title={`${artifacts.length} artifacts`}
          aria-label={`${artifacts.length} artifacts`}
        >
          +{artifacts.length - 1}
        </span>
      )}
      <ArtifactThumb artifact={newest.artifact} size="row" className="h-[50px] w-24 rounded-lg" />
    </span>
  );

  if (selection) {
    return (
      <li>
        <label className={cn(lineClass, "cursor-default", selection.selected && "bg-hover")}>
          <input
            type="checkbox"
            checked={selection.selected}
            onChange={selection.onToggle}
            aria-label={`Select ${convo.title}`}
            className="size-4 shrink-0 accent-[var(--ox-accent)]"
          />
          {text}
          {pictures}
        </label>
      </li>
    );
  }

  return (
    <li>
      <div className={cn("group relative", lineClass, menuOpen && "bg-hover")}>
        {/* The link covers the row; the picture stands beside it (it can hold links of its own). */}
        <Link to={`/chat/${convo.id}`} className={coverClass}>
          {text}
        </Link>
        <ChatStatus id={convo.id} hideOnHover={false} />
        <ChatRowMenu
          conversation={convo}
          open={menuOpen}
          onOpenChange={setMenuOpen}
          onRename={() => setRenaming(true)}
          onDelete={() => remove.mutate(convo.id)}
          onSelect={onStartSelecting}
          className="relative z-10 shrink-0"
        />
        {pictures}
      </div>
    </li>
  );
}
