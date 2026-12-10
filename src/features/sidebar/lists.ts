import type { Conversation, PinRef, Project } from "@/bindings";
import type { ProjectsSort, RecentsFilter } from "@/stores/ui";

/** How many of a pinned project's chats show under it before "View all". */
export const PROJECT_CHATS_SHOWN = 10;

/** How many chats the sidebar's Recents section lists before "View all". */
export const RECENTS_SHOWN = 30;

const DAY = 24 * 60 * 60 * 1000;

export type PinnedItem =
  | { kind: "project"; key: string; order: number; project: Project }
  | { kind: "chat"; key: string; order: number; chat: Conversation };

/** The Pinned section: pinned projects and chats, archived ones left out, in their order. */
export function pinnedItems(projects: Project[], chats: Conversation[]): PinnedItem[] {
  const items: PinnedItem[] = [
    ...projects
      .filter((p) => p.pinOrder !== null && !p.archived)
      .map((p): PinnedItem => ({
        kind: "project",
        key: `project:${p.id}`,
        order: p.pinOrder ?? 0,
        project: p,
      })),
    ...chats
      .filter((c) => c.pinOrder !== null && !c.archived)
      .map((c): PinnedItem => ({
        kind: "chat",
        key: `chat:${c.id}`,
        order: c.pinOrder ?? 0,
        chat: c,
      })),
  ];
  return items.sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
}

export function pinRefOf(item: PinnedItem): PinRef {
  return item.kind === "project"
    ? { kind: "project", id: item.project.id }
    : { kind: "chat", id: item.chat.id };
}

/** The order after moving `key` to `to` (clamped), or `null` when nothing moves. */
export function movedOrder(items: PinnedItem[], key: string, to: number): PinRef[] | null {
  const from = items.findIndex((i) => i.key === key);
  if (from < 0) return null;
  const target = Math.max(0, Math.min(items.length - 1, to));
  if (target === from) return null;
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (!item) return null;
  next.splice(target, 0, item);
  return next.map(pinRefOf);
}

/** A pinned project's chats for the sidebar, newest first, archived ones left out. */
export function projectChats(chats: Conversation[], projectId: string): Conversation[] {
  return chats.filter((c) => c.projectId === projectId && !c.archived);
}

const ACTIVITY_DAYS: Record<RecentsFilter["lastActivity"], number | null> = {
  "1d": 1,
  "3d": 3,
  "7d": 7,
  "30d": 30,
  all: null,
};

/**
 * The sidebar's Recents: chats that aren't pinned and aren't in a pinned project (those show
 * under Pinned), filtered and sorted as the filter menu says. The list arrives newest first.
 */
export function recentChats(
  chats: Conversation[],
  projects: Project[],
  filter: RecentsFilter,
  now: number,
): Conversation[] {
  const pinnedProjects = new Set(
    projects.filter((p) => p.pinOrder !== null && !p.archived).map((p) => p.id),
  );
  const days = ACTIVITY_DAYS[filter.lastActivity];
  const list = chats.filter((c) => {
    if (c.pinOrder !== null && !c.archived) return false;
    if (c.projectId && pinnedProjects.has(c.projectId)) return false;
    if (filter.status === "active" && c.archived) return false;
    if (filter.status === "archived" && !c.archived) return false;
    if (days !== null && c.updatedAt < now - days * DAY) return false;
    return true;
  });
  return sortChats(list, filter.sortBy);
}

export function sortChats(list: Conversation[], sortBy: RecentsFilter["sortBy"]): Conversation[] {
  const sorted = [...list];
  if (sortBy === "name") sorted.sort((a, b) => a.title.localeCompare(b.title));
  else if (sortBy === "created") sorted.sort((a, b) => b.createdAt - a.createdAt);
  else sorted.sort((a, b) => b.updatedAt - a.updatedAt);
  return sorted;
}

export interface DateGroup {
  label: string;
  chats: Conversation[];
}

/** Groups chats by their last activity: Today, Yesterday, Previous 7 days, 30 days, Older. */
export function groupByDate(chats: Conversation[], now: number): DateGroup[] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  const bounds: Array<[string, number]> = [
    ["Today", today],
    ["Yesterday", today - DAY],
    ["Previous 7 days", today - 7 * DAY],
    ["Previous 30 days", today - 30 * DAY],
    ["Older", Number.NEGATIVE_INFINITY],
  ];
  const groups: DateGroup[] = bounds.map(([label]) => ({ label, chats: [] }));
  for (const c of chats) {
    const i = bounds.findIndex(([, from]) => c.updatedAt >= from);
    groups[i < 0 ? groups.length - 1 : i]?.chats.push(c);
  }
  return groups.filter((g) => g.chats.length > 0);
}

/** The Projects page's order. */
export function sortProjects(list: Project[], sort: ProjectsSort): Project[] {
  const sorted = [...list];
  if (sort === "name") sorted.sort((a, b) => a.name.localeCompare(b.name));
  else if (sort === "created") sorted.sort((a, b) => b.createdAt - a.createdAt);
  else sorted.sort((a, b) => b.updatedAt - a.updatedAt);
  return sorted;
}
