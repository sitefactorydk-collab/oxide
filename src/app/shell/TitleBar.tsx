import {
  BookmarkPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
  Keyboard,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Ellipsis,
  Pin,
  Settings,
} from "lucide-react";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { Link, matchPath, useNavigate } from "react-router";
import { shortcutText } from "@/app/shortcuts";
import { InlineRename } from "@/components/InlineRename";
import { OxideMark } from "@/components/OxideMark";
import { IconButton } from "@/components/ui/IconButton";
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import { useChatMenuKeys } from "@/features/chat/chatActions";
import { ChatMenuItems } from "@/features/chat/ChatMenuItems";
import { useExportChat } from "@/features/chat/useExportChat";
import {
  useConversation,
  useDeleteConversation,
  useRenameConversation,
} from "@/features/chats/queries";
import { useApps } from "@/features/apps/queries";
import { useGames } from "@/features/games/queries";
import { ProjectMenuItems } from "@/features/projects/ProjectActions";
import { useProjectActions, useProjectDialogs } from "@/features/projects/projectHooks";
import {
  patchOf,
  TEMPLATES_PATH,
  useProject,
  useProjects,
  useTemplates,
  useUpdateProject,
} from "@/features/projects/queries";
import type { Conversation, ExportFormat, Project } from "@/bindings";
import { useReference } from "@/features/reference/store";
import { useOpenSettings } from "@/features/settings/useOpenSettings";
import { StepPill } from "@/features/workspace/StepPill";
import { useSessionPanel } from "@/features/workspace/store";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { platform } from "@/lib/platform";
import { useUi } from "@/stores/ui";
import { WindowControls } from "./WindowControls";

/**
 * Full-width top bar. The left segment lines up with the sidebar (same width and colour);
 * the rest shows the page breadcrumb, page actions and, on Windows, the caption buttons.
 * Empty areas carry `data-tauri-drag-region` so the window can be dragged and double-click
 * maximizes. macOS keeps an inset for the traffic lights; Linux uses native decorations.
 */
export function TitleBar({ pagePath }: { pagePath: string }) {
  const sidebarOpen = useUi((s) => s.sidebarOpen);
  const sidebarWidth = useUi((s) => s.sidebarWidth);
  const toggleSidebar = useUi((s) => s.toggleSidebar);
  const navigate = useNavigate();

  const chatMatch = matchPath("/chat/:id", pagePath);
  const projectMatch = matchPath("/project/:id", pagePath);
  const historyIdx = (window.history.state as { idx?: number } | null)?.idx ?? 0;

  return (
    <header
      data-tauri-drag-region
      className="flex h-titlebar shrink-0 items-stretch border-b border-line bg-app"
    >
      <div
        data-tauri-drag-region
        className={cn(
          "flex shrink-0 items-center gap-0.5 px-2",
          sidebarOpen && "border-r border-line bg-sidebar",
        )}
        style={sidebarOpen ? { width: sidebarWidth } : undefined}
      >
        {platform === "macos" && (
          <div data-tauri-drag-region className="w-[var(--ox-mac-traffic-inset)] shrink-0" />
        )}
        <AppMenu />
        <IconButton
          label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
          shortcut={shortcutText("toggleSidebar")}
          onClick={toggleSidebar}
        >
          <PanelLeft className="size-[18px]" />
        </IconButton>
        <IconButton label="Back" disabled={historyIdx === 0} onClick={() => navigate(-1)}>
          <ChevronLeft className="size-[18px]" />
        </IconButton>
        <IconButton label="Forward" onClick={() => navigate(1)}>
          <ChevronRight className="size-[18px]" />
        </IconButton>
        <div data-tauri-drag-region className="h-full flex-1" />
      </div>

      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-2 pl-4">
        <Breadcrumb pagePath={pagePath} />
        <div data-tauri-drag-region className="h-full min-w-4 flex-1" />
        {chatMatch?.params.id && <ChatPanelButtons conversationId={chatMatch.params.id} />}
        {projectMatch?.params.id && <ProjectPinButton id={projectMatch.params.id} />}
        <div className={cn(platform === "windows" ? "w-1" : "w-2")} />
      </div>

      {platform === "windows" && <WindowControls />}
    </header>
  );
}

/** The "Step n of m" pill, Save to project context (project chats) and the session panel button. */
function ChatPanelButtons({ conversationId }: { conversationId: string }) {
  const panel = useSessionPanel(conversationId);
  const { conversation } = useConversation(conversationId);
  const saveToProject = useReference((s) => s.open);
  return (
    <>
      <StepPill conversationId={conversationId} />
      {conversation?.projectId && (
        <IconButton label="Save to project context" onClick={() => saveToProject(conversation)}>
          <BookmarkPlus className="size-[18px]" />
        </IconButton>
      )}
      <IconButton
        label={panel.open ? "Hide chat details" : "Show chat details"}
        active={panel.open}
        onClick={panel.toggle}
      >
        <PanelRight className="size-[18px]" />
      </IconButton>
    </>
  );
}

function AppMenu() {
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const setSearchOpen = useUi((s) => s.setSearchOpen);
  const setShortcutsOpen = useUi((s) => s.setShortcutsOpen);
  return (
    <MenuRoot>
      <Tooltip label="Oxide menu">
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label="Oxide menu"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-hover"
          >
            <OxideMark className="size-[20px]" />
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="start">
        <MenuItem shortcut={shortcutText("newChat")} onSelect={() => navigate("/new")}>
          <Plus />
          New chat
        </MenuItem>
        <MenuItem shortcut={shortcutText("search")} onSelect={() => setSearchOpen(true)}>
          <Search />
          Search chats
        </MenuItem>
        <MenuSeparator />
        <MenuItem shortcut={shortcutText("settings")} onSelect={() => openSettings("general")}>
          <Settings />
          Settings
        </MenuItem>
        <MenuItem shortcut={shortcutText("shortcuts")} onSelect={() => setShortcutsOpen(true)}>
          <Keyboard />
          Keyboard shortcuts
        </MenuItem>
        <MenuItem onSelect={() => openSettings("about")}>
          <Info />
          About Oxide
        </MenuItem>
      </MenuContent>
    </MenuRoot>
  );
}

const PAGE_TITLES: Array<[string, string]> = [["/projects", "Projects"]];

function Breadcrumb({ pagePath }: { pagePath: string }) {
  const chat = matchPath("/chat/:id", pagePath);
  const project = matchPath("/project/:id", pagePath);
  const { project: p } = useProject(project?.params.id);
  const template = matchPath("/template/:id", pagePath);
  const utilityApp = matchPath("/apps/:id", pagePath);
  const building = matchPath("/apps/:id/build", pagePath);
  const { data: apps } = useApps();
  const t = useT();
  const studio: Crumb = ["/studio", t("nav.studio")];
  const appsTab: Crumb = ["/studio/apps", t("nav.apps")];
  const gamesTab: Crumb = ["/studio/games", t("studio.games")];

  if (chat?.params.id) return <ChatBreadcrumb id={chat.params.id} />;

  if (building?.params.id) {
    return (
      <Crumbs links={[studio, appsTab]}>
        <span className="truncate text-fg">Builder</span>
      </Crumbs>
    );
  }

  if (utilityApp?.params.id) {
    const app = apps?.find((a) => a.manifest.id === utilityApp.params.id);
    return (
      <Crumbs links={[studio, appsTab]}>
        <span className="truncate text-fg">{app?.manifest.name ?? "App"}</span>
      </Crumbs>
    );
  }

  if (pagePath.startsWith("/studio/games/")) {
    return (
      <Crumbs links={[studio, gamesTab]}>
        <GameTitle id={pagePath.slice("/studio/games/".length)} />
      </Crumbs>
    );
  }

  if (pagePath === "/studio/apps" || pagePath === "/studio/games") {
    return (
      <Crumbs links={[studio]}>
        <span className="truncate text-fg">
          {(pagePath === "/studio/apps" ? appsTab : gamesTab)[1]}
        </span>
      </Crumbs>
    );
  }

  if (project?.params.id) {
    return (
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-md">
        <Link to="/projects" className="shrink-0 text-fg-muted hover:text-fg">
          Projects
        </Link>
        <span className="text-fg-subtle">/</span>
        {p ? (
          <ProjectBreadcrumb project={p} />
        ) : (
          <span className="truncate text-fg">Unknown project</span>
        )}
      </nav>
    );
  }

  if (template?.params.id) {
    return (
      <Crumbs
        links={[
          ["/projects", "Projects"],
          [TEMPLATES_PATH, "Templates"],
        ]}
      >
        <TemplateTitle id={template.params.id} />
      </Crumbs>
    );
  }

  const title = pagePath.startsWith("/guide")
    ? t("menu.guide")
    : PAGE_TITLES.find(([path]) => pagePath === path)?.[1];
  return title ? <span className="text-md text-fg">{title}</span> : null;
}

/** An address and its label. */
type Crumb = [string, string];

function Crumbs({ links, children }: { links: Crumb[]; children: ReactNode }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-md">
      {links.map(([to, label]) => (
        <Fragment key={to}>
          <Link to={to} className="shrink-0 text-fg-muted hover:text-fg">
            {label}
          </Link>
          <span className="text-fg-subtle">/</span>
        </Fragment>
      ))}
      {children}
    </nav>
  );
}

function GameTitle({ id }: { id: string }) {
  const { data: games } = useGames();
  return (
    <span className="truncate text-fg">{games?.find((g) => g.id === id)?.title ?? "Game"}</span>
  );
}

function TemplateTitle({ id }: { id: string }) {
  const { data: templates } = useTemplates();
  return (
    <span className="truncate text-fg">
      {templates.find((t) => t.project.id === id)?.project.name ?? "Template"}
    </span>
  );
}

function ChatBreadcrumb({ id }: { id: string }) {
  const { conversation: convo } = useConversation(id);
  const { data: projects } = useProjects();
  const rename = useRenameConversation();
  const remove = useDeleteConversation();
  const exportChat = useExportChat();
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const renameRequested = useRef(false);

  if (!convo) return null;
  const startRename = () => {
    renameRequested.current = true;
    setRenaming(true);
  };
  const deleteChat = () => {
    remove.mutate(id);
    navigate("/new");
  };
  const project = convo.projectId ? projects.find((p) => p.id === convo.projectId) : undefined;

  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-md">
      {project && (
        <>
          <Link
            to={`/project/${project.id}`}
            className="max-w-[40%] shrink truncate text-fg-muted hover:text-fg"
          >
            {project.name}
          </Link>
          <span className="text-fg-subtle">/</span>
        </>
      )}
      {renaming ? (
        <InlineRename
          value={convo.title}
          className="h-8 w-72"
          onCommit={(t) => {
            rename.mutate({ id, title: t });
            setRenaming(false);
          }}
          onCancel={() => setRenaming(false)}
        />
      ) : (
        <MenuRoot open={menuOpen} onOpenChange={setMenuOpen}>
          <MenuTrigger asChild>
            <button
              type="button"
              className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-fg hover:bg-hover"
            >
              {convo.pinOrder !== null && (
                <Pin aria-label="Pinned" className="size-3.5 shrink-0 fill-current text-fg-muted" />
              )}
              <span className="truncate">{convo.title}</span>
              <ChevronDown className="size-4 shrink-0 text-fg-muted" />
            </button>
          </MenuTrigger>
          <ChatTitleMenu
            conversation={convo}
            onRename={startRename}
            onDelete={deleteChat}
            close={() => setMenuOpen(false)}
            onExport={(format) => exportChat(id, format)}
            onCloseAutoFocus={(e) => {
              // Don't pull focus back to the trigger when the rename field is taking over.
              if (renameRequested.current) e.preventDefault();
              renameRequested.current = false;
            }}
          />
        </MenuRoot>
      )}
    </nav>
  );
}

/** The chat title's menu content, with the single-key shortcuts. */
function ChatTitleMenu({
  conversation,
  onRename,
  onDelete,
  onExport,
  close,
  onCloseAutoFocus,
}: {
  conversation: Conversation;
  onRename: () => void;
  onDelete: () => void;
  onExport: (format: ExportFormat) => void;
  close: () => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const onKeyDown = useChatMenuKeys({ conversation, onRename, onDelete, close });
  return (
    <MenuContent align="start" onKeyDown={onKeyDown} onCloseAutoFocus={onCloseAutoFocus}>
      <ChatMenuItems
        conversation={conversation}
        onRename={onRename}
        onExport={onExport}
        onDelete={onDelete}
      />
    </MenuContent>
  );
}

/** The project page's name in the title bar, with its ⋯ menu (Rename, Edit details, …). */
function ProjectBreadcrumb({ project }: { project: Project }) {
  const update = useUpdateProject();
  const [renaming, setRenaming] = useState(false);
  const renameRequested = useRef(false);
  const { edit, saveTemplate, remove, dialogs } = useProjectDialogs(project);
  if (renaming) {
    return (
      <InlineRename
        value={project.name}
        className="h-8 w-72"
        onCommit={(name) => {
          update.mutate({ id: project.id, patch: patchOf({ name }) });
          setRenaming(false);
        }}
        onCancel={() => setRenaming(false)}
      />
    );
  }
  return (
    <>
      <span className="truncate text-fg">{project.name}</span>
      <MenuRoot>
        <Tooltip label="Project options">
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label="Project options"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg"
            >
              <Ellipsis className="size-4" />
            </button>
          </MenuTrigger>
        </Tooltip>
        <MenuContent
          align="start"
          onCloseAutoFocus={(e) => {
            if (renameRequested.current) e.preventDefault();
            renameRequested.current = false;
          }}
        >
          <ProjectMenuItems
            project={project}
            onRename={() => {
              renameRequested.current = true;
              setRenaming(true);
            }}
            onEdit={edit}
            onSaveTemplate={saveTemplate}
            onDelete={remove}
          />
        </MenuContent>
      </MenuRoot>
      {dialogs}
    </>
  );
}

/** The pin toggle at the right of a project page's title bar. */
function ProjectPinButton({ id }: { id: string }) {
  const { project } = useProject(id);
  if (!project) return null;
  return <ProjectPinToggle project={project} />;
}

function ProjectPinToggle({ project }: { project: Project }) {
  const { pinned, togglePin } = useProjectActions(project);
  return (
    <IconButton label={pinned ? "Unpin project" : "Pin project"} onClick={() => void togglePin()}>
      <Pin className={cn("size-[18px]", pinned && "fill-current")} />
    </IconButton>
  );
}
