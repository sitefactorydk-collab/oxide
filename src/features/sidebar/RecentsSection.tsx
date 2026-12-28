import { ListFilter } from "lucide-react";
import { Link } from "react-router";
import {
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRoot,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import { useConversations } from "@/features/chats/queries";
import { useProjects } from "@/features/projects/queries";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { DEFAULT_RECENTS_FILTER, useUi, type RecentsFilter } from "@/stores/ui";
import { ChatRow } from "./ChatRow";
import { RECENTS_SHOWN, groupByDate, recentChats } from "./lists";
import { SectionHeader } from "./SectionHeader";

const STATUS: Array<[RecentsFilter["status"], string]> = [
  ["active", "Active"],
  ["archived", "Archived"],
  ["all", "All"],
];
const ACTIVITY: Array<[RecentsFilter["lastActivity"], string]> = [
  ["1d", "1d"],
  ["3d", "3d"],
  ["7d", "7d"],
  ["30d", "30d"],
  ["all", "All"],
];
const GROUP: Array<[RecentsFilter["groupBy"], string]> = [
  ["date", "Date"],
  ["none", "None"],
];
const SORT: Array<[RecentsFilter["sortBy"], string]> = [
  ["name", "Name"],
  ["created", "Date created"],
  ["lastActivity", "Last activity"],
];

/**
 * The sidebar's Recents: chats that aren't pinned and aren't in a pinned project, with a filter
 * menu (status, last activity, grouping, order) and "View all" for the library's chats.
 */
export function RecentsSection({ activeChatId }: { activeChatId?: string }) {
  const t = useT();
  const open = useUi((s) => s.recentsOpen);
  const toggleSection = useUi((s) => s.toggleSection);
  const filter = useUi((s) => s.recentsFilter);
  const { data: conversations, isPending } = useConversations();
  const { data: projects } = useProjects();
  const now = Date.now();
  const list = recentChats(conversations, projects, filter, now).slice(0, RECENTS_SHOWN);
  const groups = filter.groupBy === "date" ? groupByDate(list, now) : [{ label: "", chats: list }];
  const filtered = JSON.stringify(filter) !== JSON.stringify(DEFAULT_RECENTS_FILTER);

  return (
    <section aria-label={t("nav.recents")} className="mb-3">
      <SectionHeader
        title={t("nav.recents")}
        open={open}
        onToggle={() => toggleSection("recents")}
        actions={<FilterMenu filtered={filtered} />}
      />
      {open && (
        <>
          {groups.map((g) => (
            <div key={g.label || "all"}>
              {g.label && <p className="px-2.5 pb-0.5 pt-2 text-xs text-fg-subtle">{g.label}</p>}
              <ul className="mt-0.5 flex flex-col gap-px">
                {g.chats.map((c) => (
                  <ChatRow key={c.id} convo={c} active={c.id === activeChatId} />
                ))}
              </ul>
            </div>
          ))}
          {list.length === 0 && !isPending && (
            <p className="px-2.5 py-1.5 text-sm text-fg-subtle">
              {conversations.length === 0 ? t("nav.noChats") : "No chats match the filter"}
            </p>
          )}
          {conversations.length > 0 && (
            <Link
              to="/library/chats"
              className="mt-px flex h-8 items-center rounded-lg px-2.5 text-sm text-fg-subtle hover:bg-hover hover:text-fg"
            >
              View all
            </Link>
          )}
        </>
      )}
    </section>
  );
}

function FilterMenu({ filtered }: { filtered: boolean }) {
  const filter = useUi((s) => s.recentsFilter);
  const set = useUi((s) => s.setRecentsFilter);
  return (
    <MenuRoot>
      <Tooltip label="Filter">
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label="Filter recents"
            className={cn(
              "inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-active hover:text-fg focus-visible:opacity-100 data-[state=open]:opacity-100",
              filtered ? "text-accent opacity-100" : "opacity-0 group-hover/header:opacity-100",
            )}
          >
            <ListFilter className="size-4" />
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="start" side="right" className="min-w-[200px]">
        <Choice
          label="Status"
          value={filter.status}
          options={STATUS}
          onChange={(status) => set({ status })}
        />
        <Choice
          label="Last activity"
          value={filter.lastActivity}
          options={ACTIVITY}
          onChange={(lastActivity) => set({ lastActivity })}
        />
        <Choice
          label="Group by"
          value={filter.groupBy}
          options={GROUP}
          onChange={(groupBy) => set({ groupBy })}
        />
        <Choice
          label="Sort by"
          value={filter.sortBy}
          options={SORT}
          onChange={(sortBy) => set({ sortBy })}
        />
      </MenuContent>
    </MenuRoot>
  );
}

/** One row of the filter menu: its name and current value, with the choices in a submenu. */
function Choice<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V;
  options: Array<[V, string]>;
  onChange: (v: V) => void;
}) {
  const current = options.find(([v]) => v === value)?.[1] ?? "";
  return (
    <MenuSub>
      <MenuSubTrigger>
        <span className="flex-1">{label}</span>
        <span className="text-sm text-fg-subtle">{current}</span>
      </MenuSubTrigger>
      <MenuSubContent className="min-w-[160px]">
        <MenuRadioGroup value={value} onValueChange={(v) => onChange(v as V)}>
          {options.map(([v, text]) => (
            <MenuRadioItem key={v} value={v}>
              {text}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuSubContent>
    </MenuSub>
  );
}
