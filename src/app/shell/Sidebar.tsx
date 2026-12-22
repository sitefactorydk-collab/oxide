import {
  CalendarClock,
  FolderClosed,
  Gauge,
  Palette,
  Plug,
  Plus,
  Search,
  Shapes,
  type LucideIcon,
} from "lucide-react";
import { useState, type PointerEvent as ReactPointerEvent } from "react";
import { Link, useMatch } from "react-router";
import { shortcutText } from "@/app/shortcuts";
import { Tooltip } from "@/components/ui/Tooltip";
import { useCurrentBenchmark } from "@/features/benchmarks/queries";
import { useConversation } from "@/features/chats/queries";
import { PinnedSection } from "@/features/sidebar/PinnedSection";
import { RecentsSection } from "@/features/sidebar/RecentsSection";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { SIDEBAR_DEFAULT, useUi } from "@/stores/ui";
import { ProfileMenu } from "./ProfileMenu";

export function Sidebar({ activeChatId }: { activeChatId?: string }) {
  const width = useUi((s) => s.sidebarWidth);
  const setSearchOpen = useUi((s) => s.setSearchOpen);
  const t = useT();
  const benchmarkRunning = useCurrentBenchmark() !== null;
  // A pinned project's row is active on its page and in any of its chats.
  const projectPage = useMatch("/project/:id");
  const { conversation: activeChat } = useConversation(activeChatId);
  const activeProjectId = projectPage?.params.id ?? activeChat?.projectId ?? undefined;

  return (
    <aside
      aria-label={t("nav.sidebar")}
      className="relative flex shrink-0 flex-col border-r border-line bg-sidebar"
      style={{ width }}
    >
      <nav aria-label="Primary" className="flex flex-col gap-0.5 px-2 pt-2">
        <NavItem
          to="/new"
          icon={Plus}
          label={t("nav.newChat")}
          shortcut={shortcutText("newChat")}
        />
        <Tooltip label={t("nav.searchChats")} shortcut={shortcutText("search")} side="right">
          <button type="button" onClick={() => setSearchOpen(true)} className={navItemClass(false)}>
            <Search className="size-[18px] shrink-0 text-fg-muted" />
            <span className="flex-1 text-left">{t("nav.search")}</span>
          </button>
        </Tooltip>
        <NavItem to="/projects" icon={FolderClosed} label={t("nav.projects")} />
        <NavItem to="/studio" also="/apps" icon={Palette} label={t("nav.studio")} end={false} />
        <NavItem to="/artifacts" icon={Shapes} label={t("nav.artifacts")} />
        <NavItem
          to="/benchmarks"
          icon={Gauge}
          label={t("nav.benchmarks")}
          end={false}
          busy={benchmarkRunning}
        />
        <NavItem to="/scheduled" icon={CalendarClock} label={t("nav.scheduled")} end={false} />
        <NavItem
          to="/plugins"
          icon={Plug}
          label={t("nav.plugins")}
          shortcut={shortcutText("plugins")}
        />
      </nav>

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <PinnedSection activeChatId={activeChatId} activeProjectId={activeProjectId} />
        <RecentsSection activeChatId={activeChatId} />
      </div>

      <div className="border-t border-line p-2">
        <ProfileMenu />
      </div>

      <ResizeHandle />
    </aside>
  );
}

function navItemClass(active: boolean): string {
  return cn(
    "flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-md text-fg transition-colors",
    active ? "bg-active" : "hover:bg-hover",
  );
}

function NavItem({
  to,
  icon: Icon,
  label,
  shortcut,
  end = true,
  also,
  busy = false,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  shortcut?: string;
  /** Only the exact path counts as active (`false`: its sub-pages too). */
  end?: boolean;
  /** Another path whose pages belong here too. */
  also?: string;
  /** Something runs there now: a small dot after the label. */
  busy?: boolean;
}) {
  const own = useMatch({ path: to, end }) !== null;
  const other = useMatch({ path: also ?? to, end }) !== null;
  const active = own || other;
  const link = (
    <Link to={to} aria-current={active ? "page" : undefined} className={navItemClass(active)}>
      <Icon className="size-[18px] shrink-0 text-fg-muted" />
      <span className="flex-1">{label}</span>
      {busy && (
        <span
          role="status"
          aria-label="Running"
          className="size-2 shrink-0 animate-pulse rounded-full bg-accent"
        />
      )}
    </Link>
  );
  // Shortcuts live in tooltips, keeping the sidebar as quiet as the reference design.
  return shortcut ? (
    <Tooltip label={label} shortcut={shortcut} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

/** Drag the sidebar's right edge to resize; double-click resets. */
function ResizeHandle() {
  const setWidth = useUi((s) => s.setSidebarWidth);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = useUi.getState().sidebarWidth;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    setDragging(true);
    const onMove = (ev: PointerEvent) => setWidth(startW + ev.clientX - startX);
    const onUp = () => {
      setDragging(false);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      onPointerDown={onPointerDown}
      onDoubleClick={() => setWidth(SIDEBAR_DEFAULT)}
      className={cn(
        "absolute -right-[3px] top-0 z-10 h-full w-[6px] cursor-col-resize transition-colors",
        dragging ? "bg-accent/40" : "hover:bg-line-strong",
      )}
    />
  );
}
