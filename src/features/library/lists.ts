import type { ArtifactSummary, Conversation, ScheduledTask } from "@/bindings";
import { formatRelative } from "@/lib/time";
import type { ArtifactsSort } from "@/stores/ui";

export type Status = "active" | "archived" | "all";

export const STATUS_OPTIONS: ReadonlyArray<readonly [Status, string]> = [
  ["active", "Active"],
  ["archived", "Archived"],
  ["all", "All"],
];

/** A row of the Recents tab. */
export type RecentItem =
  | { kind: "chat"; key: string; at: number; chat: Conversation }
  | { kind: "artifact"; key: string; at: number; summary: ArtifactSummary };

export function hasStatus(archived: boolean, status: Status): boolean {
  return status === "all" || archived === (status === "archived");
}

/** Chats and artifacts together, newest first. */
export function mergeRecents(chats: Conversation[], artifacts: ArtifactSummary[]): RecentItem[] {
  return [
    ...chats.map((chat): RecentItem => ({
      kind: "chat",
      key: `chat:${chat.id}`,
      at: chat.updatedAt,
      chat,
    })),
    ...artifacts.map((summary): RecentItem => ({
      kind: "artifact",
      key: `artifact:${summary.artifact.id}`,
      at: summary.artifact.updatedAt,
      summary,
    })),
  ].sort((a, b) => b.at - a.at);
}

function startOfDay(ts: number, daysBack = 0): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysBack).getTime();
}

/** "Today", "Yesterday", "Friday 25 Dec" (the year only when it isn't this year's). */
export function dayLabel(ts: number, now: number): string {
  const day = startOfDay(ts);
  if (day >= startOfDay(now)) return "Today";
  if (day === startOfDay(now, 1)) return "Yesterday";
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** One group per day. The items arrive newest first. */
export function groupByDay<T extends { at: number }>(
  items: T[],
  now: number,
): Array<{ label: string; items: T[] }> {
  const groups: Array<{ label: string; items: T[] }> = [];
  for (const item of items) {
    const label = dayLabel(item.at, now);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

/** A row's time under its day: how long ago for today, else the time of day. */
export function timeInDay(ts: number, now: number): string {
  if (startOfDay(ts) >= startOfDay(now)) return formatRelative(ts, now);
  return new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** "Updated 3 hours ago", "Updated yesterday", "Updated 12 Oct". */
export function updatedText(ts: number, now: number = Date.now()): string {
  return `Updated ${formatRelative(ts, now).replace(/^Yesterday$/, "yesterday")}`;
}

export function matchesArtifact(r: ArtifactSummary, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    !needle ||
    `${r.artifact.title} ${r.conversationTitle} ${r.excerpt}`.toLowerCase().includes(needle)
  );
}

export function sortArtifacts(list: ArtifactSummary[], sort: ArtifactsSort): ArtifactSummary[] {
  const sorted = [...list];
  if (sort === "name") sorted.sort((a, b) => a.artifact.title.localeCompare(b.artifact.title));
  else if (sort === "created") sorted.sort((a, b) => b.artifact.createdAt - a.artifact.createdAt);
  else sorted.sort((a, b) => b.artifact.updatedAt - a.artifact.updatedAt);
  return sorted;
}

/** Each chat's artifacts, newest first. */
export function artifactsByChat(list: ArtifactSummary[]): Map<string, ArtifactSummary[]> {
  const map = new Map<string, ArtifactSummary[]>();
  for (const r of sortArtifacts(list, "updated")) {
    const of = map.get(r.artifact.conversationId);
    if (of) of.push(r);
    else map.set(r.artifact.conversationId, [r]);
  }
  return map;
}

export type TasksShown = "all" | "on" | "paused";
export type TasksSort = "next" | "name";

export function listTasks(
  tasks: ScheduledTask[],
  query: string,
  show: TasksShown,
  sort: TasksSort,
): ScheduledTask[] {
  const needle = query.trim().toLowerCase();
  const list = tasks.filter(
    (t) =>
      (show === "all" || t.enabled === (show === "on")) &&
      (!needle || `${t.name} ${t.prompt}`.toLowerCase().includes(needle)),
  );
  // Tasks with nothing planned come last.
  const next = (t: ScheduledTask) =>
    t.enabled && t.nextRunAt ? t.nextRunAt : Number.MAX_SAFE_INTEGER;
  return list.sort(
    (a, b) => (sort === "next" ? next(a) - next(b) : 0) || a.name.localeCompare(b.name),
  );
}
