import { Settings2, ShieldAlert, X } from "lucide-react";
import { Popover as P } from "radix-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { GrantLevel, LevelStates, PermissionMode, ToolCheckRow } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { Segmented } from "@/features/settings/ui";
import {
  useChatGrants,
  useRevokeGrant,
  useSetToolGrant,
  useToolChecks,
} from "@/features/tools/queries";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { grantLabel } from "./grants";
import { useToolCheckFocus } from "./store";
import {
  ALL_TOOLS_LEVELS,
  GRANT_LEVELS,
  allToolsNote,
  allToolsNowLine,
  TOOL_CHECKS_SHOWN,
  choiceOf,
  connectorNowLine,
  groupRows,
  levelTitle,
  statusText,
  toolName,
  toolNowLine,
  visibleRows,
  type GrantChoice,
} from "./toolCheckText";

/** Which gear menu is open: a tool's (`tool:<key>`) or a connector's (`conn:<server>`). */
type MenuId = string | null;

/**
 * Tool Checks (Phase 35): every tool the chat used, grouped by connector, with how each is
 * handled now. A gear on a tool, and on a connector, decides whether it may run without asking
 * in this chat, in this project or everywhere.
 */
export function ToolChecks({
  id,
  wrap,
}: {
  id: string;
  wrap: (title: string, aside: ReactNode, body: ReactNode) => ReactNode;
}) {
  const { data } = useToolChecks(id);
  const rows = data?.rows ?? [];
  const mode: PermissionMode = data?.mode ?? "manual";
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<MenuId>(null);
  const focus = useToolCheckFocus();
  const focusRow =
    focus.conversationId === id && focus.toolUseId
      ? rows.find((r) => r.toolUseIds.includes(focus.toolUseId ?? ""))
      : undefined;
  const focusKey = focusRow?.toolKey ?? null;
  const listRef = useRef<HTMLDivElement>(null);
  const handled = useRef(0);

  // A click on a tool line's Auto mark: scroll to the tool's row and open its menu.
  useEffect(() => {
    if (!focusKey || focus.conversationId !== id || handled.current === focus.nonce) return;
    handled.current = focus.nonce;
    setMenu(`tool:${focusKey}`);
    const scroll = (tries: number) => {
      const el = listRef.current?.querySelector(`[data-tool-check="${CSS.escape(focusKey)}"]`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      else if (tries > 0) setTimeout(() => scroll(tries - 1), 16);
    };
    scroll(10);
  }, [focusKey, focus.nonce, focus.conversationId, id]);

  const aside = (
    <span className="flex items-center gap-1">
      {rows.length > 0 && (
        <span className="text-xs tabular-nums text-fg-subtle">
          {rows.length} {rows.length === 1 ? "tool" : "tools"}
        </span>
      )}
      {allToolsNote(data?.allTools) && (
        <span className="text-xs text-accent">· {allToolsNote(data?.allTools)}</span>
      )}
      <GearMenu
        label="Tool checks for all tools"
        open={menu === "all"}
        onOpenChange={(o) => setMenu(o ? "all" : null)}
      >
        <AllToolsMenu id={id} states={data?.allTools} projectId={data?.projectId ?? null} />
      </GearMenu>
    </span>
  );

  if (rows.length === 0) {
    return wrap(
      "Tool Checks",
      aside,
      <p className="text-sm text-fg-subtle">
        Tools this chat uses show here. Use a tool’s gear to let it run without asking.
      </p>,
    );
  }
  const shown = visibleRows(rows, all, focusKey);
  const groups = groupRows(shown);
  const hidden = rows.length - shown.length;
  return wrap(
    "Tool Checks",
    aside,
    <div ref={listRef} className="flex flex-col gap-2">
      {groups.map((g) => (
        <div
          key={g.server ?? "builtin"}
          role="group"
          aria-label={g.server ?? "Built-in tools"}
          className="flex flex-col"
        >
          <div className="flex items-center gap-1 px-1 pb-0.5">
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg-muted">
              {g.server ?? "Built-in tools"}
            </span>
            {g.server !== null && (
              <GearMenu
                label={`Tool checks for all ${g.server} tools`}
                open={menu === `conn:${g.server}`}
                onOpenChange={(o) => setMenu(o ? `conn:${g.server}` : null)}
              >
                <ConnectorMenu
                  id={id}
                  server={g.server}
                  row={g.rows[0]}
                  projectId={data?.projectId ?? null}
                />
              </GearMenu>
            )}
          </div>
          <ul aria-label={`${g.server ?? "Built-in"} tools`} className="flex flex-col">
            {g.rows.map((r) => (
              <li
                key={r.toolKey}
                data-tool-check={r.toolKey}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-1 py-1",
                  focusKey === r.toolKey && "bg-hover",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-base text-fg">
                    <span className="min-w-0 truncate">{toolName(r)}</span>
                    <span
                      aria-label={`Ran ${r.runs} ${r.runs === 1 ? "time" : "times"}`}
                      className="shrink-0 rounded bg-sunken px-1.5 text-xs tabular-nums text-fg-subtle"
                    >
                      {r.runs}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "block truncate text-xs",
                      r.status === "allowed" ? "text-accent" : "text-fg-subtle",
                    )}
                  >
                    {statusText(r)}
                  </span>
                </span>
                <GearMenu
                  label={`Tool checks for ${toolName(r)}`}
                  open={menu === `tool:${r.toolKey}`}
                  onOpenChange={(o) => setMenu(o ? `tool:${r.toolKey}` : null)}
                >
                  <ToolMenu id={id} row={r} mode={mode} />
                </GearMenu>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="self-start rounded-md px-1 text-sm text-fg-muted hover:bg-hover hover:text-fg"
        >
          View all ({rows.length})
        </button>
      )}
      {all && rows.length > TOOL_CHECKS_SHOWN && (
        <button
          type="button"
          onClick={() => setAll(false)}
          className="self-start rounded-md px-1 text-sm text-fg-muted hover:bg-hover hover:text-fg"
        >
          Show fewer
        </button>
      )}
    </div>,
  );
}

function GearMenu({
  label,
  open,
  onOpenChange,
  children,
}: {
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <P.Root open={open} onOpenChange={onOpenChange}>
      <P.Trigger asChild>
        <IconButton size="sm" label={label}>
          <Settings2 className="size-3.5" />
        </IconButton>
      </P.Trigger>
      <P.Portal>
        <P.Content
          role="dialog"
          aria-label={label}
          side="left"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="ox-pop z-50 flex w-80 flex-col gap-3 rounded-xl border border-line bg-raised p-4 text-base text-fg shadow-lg outline-none"
        >
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

const CHOICES: Array<{ id: GrantChoice; label: string }> = [
  { id: "allowed", label: "Allowed" },
  { id: "ask", label: "Ask" },
  { id: "unset", label: "Not set" },
];

/** One three-way control per level; "This project" only for chats in a project. */
function LevelControls({
  title,
  states,
  projectId,
  onChange,
  only,
}: {
  title: string;
  states: LevelStates | null | undefined;
  projectId: string | null;
  onChange: (level: GrantLevel, choice: GrantChoice) => void;
  /** The levels offered (default: all three). */
  only?: GrantLevel[];
}) {
  const levels = (only ?? GRANT_LEVELS).filter((l) => l !== "project" || projectId !== null);
  return (
    <div className="flex flex-col gap-2">
      {levels.map((level) => (
        <div key={level} className="flex items-center justify-between gap-3">
          <span className="text-sm text-fg">{levelTitle(level)}</span>
          <Segmented<GrantChoice>
            label={`${title}: ${levelTitle(level)}`}
            value={choiceOf(states, level)}
            options={CHOICES}
            onChange={(c) => onChange(level, c)}
          />
        </div>
      ))}
    </div>
  );
}

function useChange(id: string, unit: string, projectId: string | null) {
  const set = useSetToolGrant();
  return (level: GrantLevel, choice: GrantChoice) =>
    set.mutate(
      {
        unit,
        level,
        state: choice === "unset" ? null : choice,
        conversationId: id,
        projectId: level === "project" ? projectId : null,
      },
      { onError: (e) => toast(errorMessage(e), "error") },
    );
}

function ToolMenu({ id, row, mode }: { id: string; row: ToolCheckRow; mode: PermissionMode }) {
  const change = useChange(id, row.toolKey, row.grant.projectId);
  const name = toolName(row);
  if (row.grant.hardStop) {
    return (
      <>
        <MenuTitle>{name}</MenuTitle>
        <p className="flex items-start gap-2 text-sm text-fg-muted">
          <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-subtle" />
          <span>{row.grant.hardStop}</span>
        </p>
        <ChatOnlyGrants id={id} toolKey={row.toolKey} />
      </>
    );
  }
  return (
    <>
      <MenuTitle sub={row.server ?? undefined}>{name}</MenuTitle>
      <LevelControls
        title={name}
        states={row.grant.tool}
        projectId={row.grant.projectId}
        onChange={change}
      />
      <p className="border-t border-line pt-2 text-sm text-fg-muted">{toolNowLine(row, mode)}</p>
    </>
  );
}

function ConnectorMenu({
  id,
  server,
  row,
  projectId,
}: {
  id: string;
  server: string;
  row: ToolCheckRow | undefined;
  projectId: string | null;
}) {
  const change = useChange(id, `${server}/*`, projectId);
  const states = row?.grant.connector;
  return (
    <>
      <MenuTitle sub="A tool’s own setting beats this one">All {server} tools</MenuTitle>
      <LevelControls
        title={`All ${server} tools`}
        states={states}
        projectId={projectId}
        onChange={change}
      />
      <p className="border-t border-line pt-2 text-sm text-fg-muted">
        {connectorNowLine(server, states)}
      </p>
    </>
  );
}

function MenuTitle({ children, sub }: { children: ReactNode; sub?: string }) {
  return (
    <div>
      <div className="font-semibold text-fg">{children}</div>
      {sub && <div className="text-xs text-fg-subtle">{sub}</div>}
    </div>
  );
}

/**
 * What this chat allowed on cards for a tool no grant can change: shell commands one at a
 * time, apps on the screen, or the tool itself (Python in Manual) — each with Ask again.
 */
function ChatOnlyGrants({ id, toolKey }: { id: string; toolKey: string }) {
  const { data } = useChatGrants(id);
  const revoke = useRevokeGrant(id);
  const keys = (data ?? []).filter(
    (k) =>
      k === toolKey ||
      k.startsWith(`${toolKey}:`) ||
      (toolKey === "builtin/computer" && k.startsWith("computer-app/")),
  );
  if (keys.length === 0) return null;
  return (
    <div className="border-t border-line pt-2">
      <div className="pb-1 text-xs font-medium text-fg-muted">Allowed on cards in this chat</div>
      <ul aria-label="Allowed on cards in this chat" className="flex flex-col">
        {keys.map((k) => (
          <li key={k} className="flex items-center gap-2 py-0.5 text-sm">
            <span className="min-w-0 flex-1 truncate text-fg">{grantLabel(k)}</span>
            <IconButton
              size="sm"
              label={`Ask again for ${grantLabel(k)}`}
              onClick={() => revoke.mutate(k)}
            >
              <X className="size-3.5" />
            </IconButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * All tools (`*`) for this chat and, in a project, the project: every tool used now or later,
 * except the ones that always ask and media generation. A tool's or connector's own setting
 * on the same level beats it.
 */
function AllToolsMenu({
  id,
  states,
  projectId,
}: {
  id: string;
  states: LevelStates | null | undefined;
  projectId: string | null;
}) {
  const change = useChange(id, "*", projectId);
  return (
    <>
      <MenuTitle sub="Tools used now and later in this chat">All tools</MenuTitle>
      <LevelControls
        title="All tools"
        states={states}
        projectId={projectId}
        onChange={change}
        only={ALL_TOOLS_LEVELS}
      />
      <p className="text-xs text-fg-subtle">
        Not covered: Python, shell commands, computer use, saving skills, reports, deleting for
        good, media generation and tools on your Always ask list. A tool’s or connector’s own
        setting beats this one.
      </p>
      <p className="border-t border-line pt-2 text-sm text-fg-muted">
        {allToolsNowLine(states, projectId !== null)}
      </p>
    </>
  );
}
