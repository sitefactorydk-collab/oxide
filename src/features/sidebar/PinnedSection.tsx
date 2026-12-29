import { ChevronDown, ChevronRight, Ellipsis, FolderClosed, ListCollapse } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { Link, NavLink, useMatch } from "react-router";
import type { Project } from "@/bindings";
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import { useConversations } from "@/features/chats/queries";
import { ProjectMenuItems } from "@/features/projects/ProjectActions";
import { useProjectDialogs } from "@/features/projects/projectHooks";
import { useProjects, useReorderPins } from "@/features/projects/queries";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { useUi } from "@/stores/ui";
import { ChatRow } from "./ChatRow";
import {
  PROJECT_CHATS_SHOWN,
  movedOrder,
  pinnedItems,
  projectChats,
  type PinnedItem,
} from "./lists";
import { SectionHeader } from "./SectionHeader";

/**
 * The sidebar's Pinned section: pinned projects and chats in one order. A project expands in
 * place to show its latest chats. Rows move with the mouse (drag) or, after Reorder in a row's
 * menu, with ↑ and ↓ (Enter or Esc to finish).
 */
export function PinnedSection({
  activeChatId,
  activeProjectId,
}: {
  activeChatId?: string;
  activeProjectId?: string;
}) {
  const t = useT();
  const open = useUi((s) => s.pinnedOpen);
  const toggleSection = useUi((s) => s.toggleSection);
  const collapseOthers = useUi((s) => s.collapseOtherProjects);
  const { data: projects } = useProjects();
  const { data: conversations } = useConversations();
  const reorder = useReorderPins();
  const items = pinnedItems(projects, conversations);
  const [moving, setMoving] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");

  const moveTo = (key: string, to: number) => {
    const order = movedOrder(items, key, to);
    if (!order) return;
    reorder.mutate(order);
    const place = order.findIndex((p) => `${p.kind}:${p.id}` === key) + 1;
    setAnnounce(`Moved to place ${place} of ${order.length}`);
  };

  // Leaving the move mode: a click anywhere else.
  useEffect(() => {
    if (!moving) return;
    const onDown = (e: PointerEvent) => {
      const row = (e.target as Element | null)?.closest?.("[data-pin-key]");
      if (row?.getAttribute("data-pin-key") !== moving) setMoving(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [moving]);

  if (items.length === 0) return null;

  return (
    <section aria-label={t("nav.pinned")} className="mb-3">
      <SectionHeader
        title={t("nav.pinned")}
        open={open}
        onToggle={() => toggleSection("pinned")}
        actions={
          <MenuRoot>
            <Tooltip label="More options">
              <MenuTrigger asChild>
                <button
                  type="button"
                  aria-label="More options for Pinned"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted opacity-0 hover:bg-active hover:text-fg focus-visible:opacity-100 group-hover/header:opacity-100 data-[state=open]:opacity-100"
                >
                  <Ellipsis className="size-4" />
                </button>
              </MenuTrigger>
            </Tooltip>
            <MenuContent align="start">
              <MenuItem onSelect={() => collapseOthers(activeProjectId)}>
                <ListCollapse />
                Collapse others
              </MenuItem>
            </MenuContent>
          </MenuRoot>
        }
      />
      {open && (
        <ul className="mt-0.5 flex flex-col gap-px">
          {items.map((item, index) => (
            <PinnedRow
              key={item.key}
              item={item}
              moving={moving === item.key}
              dragOver={dragging !== null && dragging !== item.key}
              activeChatId={activeChatId}
              activeProjectId={activeProjectId}
              onStartMoving={() => setMoving(item.key)}
              onMoveKey={(e) => {
                if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  moveTo(item.key, index + (e.key === "ArrowUp" ? -1 : 1));
                } else if (e.key === "Enter" || e.key === "Escape") {
                  e.preventDefault();
                  setMoving(null);
                  setAnnounce("");
                }
              }}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", item.key);
                setDragging(item.key);
              }}
              onDragEnd={() => setDragging(null)}
              onDrop={(e) => {
                e.preventDefault();
                const key = dragging ?? e.dataTransfer.getData("text/plain");
                setDragging(null);
                if (key) moveTo(key, index);
              }}
            />
          ))}
        </ul>
      )}
      <span role="status" aria-live="polite" className="sr-only">
        {announce}
      </span>
    </section>
  );
}

function PinnedRow({
  item,
  moving,
  dragOver,
  activeChatId,
  activeProjectId,
  onStartMoving,
  onMoveKey,
  onDragStart,
  onDragEnd,
  onDrop,
}: {
  item: PinnedItem;
  moving: boolean;
  dragOver: boolean;
  activeChatId?: string;
  activeProjectId?: string;
  onStartMoving: () => void;
  onMoveKey: (e: KeyboardEvent) => void;
  onDragStart: (e: DragEvent) => void;
  onDragEnd: () => void;
  onDrop: (e: DragEvent) => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  // Keep the keyboard on the row while it moves (it moves in the DOM as the order changes).
  useEffect(() => {
    if (moving) ref.current?.focus();
  });

  return (
    <li
      ref={ref}
      data-pin-key={item.key}
      tabIndex={moving ? 0 : undefined}
      role={moving ? "group" : undefined}
      aria-label={
        moving
          ? `Moving ${item.kind === "project" ? item.project.name : item.chat.title}. Use the up and down arrow keys, then Enter.`
          : undefined
      }
      onKeyDown={moving ? onMoveKey : undefined}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={(e) => {
        if (dragOver) e.preventDefault();
      }}
      onDrop={onDrop}
      className={cn(
        "rounded-lg outline-none",
        moving && "ring-2 ring-accent ring-offset-1 ring-offset-sidebar",
      )}
    >
      {item.kind === "project" ? (
        <ProjectRow
          project={item.project}
          active={item.project.id === activeProjectId}
          activeChatId={activeChatId}
          onReorder={onStartMoving}
        />
      ) : (
        <ul>
          <ChatRow convo={item.chat} active={item.chat.id === activeChatId} />
        </ul>
      )}
    </li>
  );
}

/** A pinned project: expands in place to its latest chats, with a ⋯ menu. */
function ProjectRow({
  project,
  active,
  activeChatId,
  onReorder,
}: {
  project: Project;
  active: boolean;
  activeChatId?: string;
  onReorder: () => void;
}) {
  const expanded = useUi((s) => s.expandedProjects.includes(project.id));
  const setExpanded = useUi((s) => s.setProjectExpanded);
  const { data: conversations } = useConversations();
  const onPage = useMatch(`/project/${project.id}`) !== null;
  const [menuOpen, setMenuOpen] = useState(false);
  const reorderRequested = useRef(false);
  const { edit, saveTemplate, remove, dialogs } = useProjectDialogs(project);
  const chats = expanded ? projectChats(conversations, project.id) : [];

  return (
    <div>
      <div
        className={cn(
          "group relative flex h-9 items-center rounded-lg transition-colors",
          active || onPage ? "bg-active" : "hover:bg-hover",
          menuOpen && !active && "bg-hover",
        )}
      >
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={`${expanded ? "Hide" : "Show"} chats in ${project.name}`}
          onClick={() => setExpanded(project.id)}
          className="ml-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-active hover:text-fg"
        >
          {expanded ? (
            <ChevronDown className="size-4" />
          ) : (
            <>
              <FolderClosed className="size-4 group-hover:hidden" />
              <ChevronRight className="hidden size-4 group-hover:block" />
            </>
          )}
        </button>
        <NavLink
          to={`/project/${project.id}`}
          title={project.name}
          onClick={() => setExpanded(project.id, true)}
          className="flex h-full min-w-0 flex-1 items-center pl-1 pr-8 text-md text-fg"
        >
          <span className="truncate">{project.name}</span>
        </NavLink>
        <MenuRoot open={menuOpen} onOpenChange={setMenuOpen}>
          <Tooltip label="More options">
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={`More options for ${project.name}`}
                className={cn(
                  "absolute right-1 inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-active hover:text-fg",
                  menuOpen
                    ? "opacity-100"
                    : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100",
                )}
              >
                <Ellipsis className="size-4" />
              </button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent
            align="start"
            onCloseAutoFocus={(e) => {
              // The row takes the keyboard for Reorder.
              if (reorderRequested.current) e.preventDefault();
              reorderRequested.current = false;
            }}
          >
            <ProjectMenuItems
              project={project}
              showPin
              onReorder={() => {
                reorderRequested.current = true;
                onReorder();
              }}
              onEdit={edit}
              onSaveTemplate={saveTemplate}
              onDelete={remove}
            />
          </MenuContent>
        </MenuRoot>
      </div>
      {expanded && (
        <ul
          aria-label={`Chats in ${project.name}`} // The line hangs from the middle of the project's icon, from the first chat to View all.
          className="relative mt-px flex flex-col gap-px before:absolute before:inset-y-0.5 before:left-[18px] before:w-px before:bg-line-strong before:content-['']"
        >
          {chats.slice(0, PROJECT_CHATS_SHOWN).map((c) => (
            <ChatRow key={c.id} convo={c} active={c.id === activeChatId} nested />
          ))}
          {chats.length === 0 ? (
            <li className="ml-6 px-2.5 py-1.5 text-sm text-fg-subtle">No chats yet</li>
          ) : (
            <li className="ml-6">
              <Link
                to={`/project/${project.id}`}
                className="flex h-8 items-center rounded-lg px-2.5 text-sm text-fg-subtle hover:bg-hover hover:text-fg"
              >
                View all
              </Link>
            </li>
          )}
        </ul>
      )}
      {dialogs}
    </div>
  );
}
