/**
 * What the AI panel lists: what was asked for and done. It is kept beside the plugin's
 * checkpoints, so a plugin of the same name in another folder has a log of its own, and deleting
 * a plugin for good takes it along.
 */
import { folder, storage } from "oxide";
import { checkpointsOf, homeOf, logOf } from "./checkpoints";
import type { LogEntry } from "./types";

const MOST_LOG = 30;

/** Until version 2.0.1 it was in the app's storage, by the folder's name only. */
const oldKey = (folderName: string) => `history:${folderName}`;

/** The old log, when it is this plugin's. */
async function oldLog(folderName: string): Promise<LogEntry[]> {
  const list = await storage.get<LogEntry[]>(oldKey(folderName)).catch(() => undefined);
  if (!Array.isArray(list) || list.length === 0) return [];
  // One that names checkpoints belongs to the plugin that has them. Without any there is no
  // telling, and it is shown as before.
  const named = list.flatMap((e) => (e.checkpoint ? [e.checkpoint] : []));
  if (named.length === 0) return list;
  const mine = await checkpointsOf(folderName);
  return mine.some((c) => named.includes(c.id)) ? list : [];
}

/** The plugin's log, or null when it has none yet. Throws when it is there but can't be read. */
async function stored(folderName: string): Promise<LogEntry[] | null> {
  const at = logOf(folderName);
  const there = await folder.list(homeOf(folderName)).catch(() => []);
  if (!there.some((e) => e.path === at)) return null;
  const list: unknown = JSON.parse(await folder.readText(at));
  return Array.isArray(list) ? (list as LogEntry[]) : [];
}

/** The newest first. */
export const readLog = async (folderName: string): Promise<LogEntry[]> => {
  try {
    return (await stored(folderName)) ?? (await oldLog(folderName));
  } catch {
    return [];
  }
};

/**
 * Adds to the log and returns it. `fresh`: the plugin was just made, so an old log of that name
 * isn't its own. The old log itself stays where it is: nothing of it is lost.
 */
export async function writeLog(
  folderName: string,
  entry: LogEntry,
  fresh: boolean,
): Promise<LogEntry[]> {
  try {
    const before = (await stored(folderName)) ?? (fresh ? [] : await oldLog(folderName));
    const list = [entry, ...before].slice(0, MOST_LOG);
    await folder.write(logOf(folderName), JSON.stringify(list));
    return list;
  } catch {
    // The work itself is done; a log that can't be read now isn't written over.
    return [entry];
  }
}

/**
 * Before a plugin is deleted for good: the old log goes too, when it is certain that it is this
 * plugin's. The new one is with the checkpoints.
 */
export async function forgetLog(folderName: string): Promise<void> {
  const mine = await oldLog(folderName);
  if (mine.some((e) => e.checkpoint)) {
    await storage.delete(oldKey(folderName)).catch(() => undefined);
  }
}
