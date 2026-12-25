/**
 * Checkpoints: a plugin as it was before something changed it, so any earlier state can be
 * brought back. They are in a folder beside the plugins, never in a plugin or its ZIP:
 *
 *   .oxide-history/<plugin's folder>/<id>.json       one checkpoint
 *   .oxide-history/<plugin's folder>/blobs/<sha256>  the files' contents, each once
 *   .oxide-history/<plugin's folder>/<id>/           a whole plugin that was moved here
 *   .oxide-history/<plugin's folder>/log.json        what the AI panel lists (`log.ts`)
 *
 * Before a change in place (the AI, a restore) the files are copied. A plugin that is deleted
 * or replaced is moved: that works or it doesn't, so there is never half a plugin.
 */
import { folder } from "oxide";
import { incoming, loadPlugin, type Loaded } from "./disk";
import { sha256 } from "./sha256";
import { message } from "./text";
import type { Change } from "./types";

const HOME = ".oxide-history";
/** Most checkpoints a plugin keeps; the oldest go first. */
export const MOST_CHECKPOINTS = 30;
/** Files above this can't be read or written through the SDK. */
const MOST_BYTES = 20 * 1024 * 1024;

export type CheckpointKind = "ai" | "undo" | "restore" | "replace" | "delete" | "file" | "version";

export interface SavedFile {
  path: string;
  size: number;
  /** Its content's name under `blobs/`; null when the file was too large to keep. */
  hash: string | null;
  text: boolean;
}

export interface Checkpoint {
  id: string;
  at: number;
  /** What came right after it. */
  kind: CheckpointKind;
  /** That in words (“Add a title color”). */
  label: string;
  /** The plugin's name and version then. */
  name: string;
  version: string;
  /** The plugin's files; null when the whole plugin was moved here. */
  files: SavedFile[] | null;
  dirs: string[];
  /** After an AI change: the files it changed, as it left them (null: deleted). */
  after?: Array<{ path: string; hash: string | null }>;
  /** Those of them that were put back since. */
  undone?: string[];
}

export interface About {
  kind: CheckpointKind;
  label: string;
  name: string;
  version: string;
}

export const homeOf = (folderName: string) => `${HOME}/${folderName}`;
/** The AI panel's log, which isn't a checkpoint. */
export const logOf = (folderName: string) => `${homeOf(folderName)}/log.json`;
const jsonOf = (folderName: string, id: string) => `${homeOf(folderName)}/${id}.json`;
const blobOf = (folderName: string, hash: string) => `${homeOf(folderName)}/blobs/${hash}`;
const bytesOf = (content: string | Uint8Array) =>
  typeof content === "string" ? new TextEncoder().encode(content) : content;
const hashOf = (content: string | Uint8Array) => sha256(bytesOf(content));

/** The files of a plugin (at `at`) by their content; `name` may also save it. */
async function filesOf(
  at: string,
  plugin: Loaded,
  name: (content: string | Uint8Array) => string | Promise<string> = hashOf,
): Promise<SavedFile[]> {
  const files: SavedFile[] = [];
  for (const f of plugin.list) {
    const hash =
      f.size > MOST_BYTES
        ? null
        : await name(f.content ?? (await folder.readBytes(`${at}/${f.path}`)));
    files.push({ path: f.path, size: f.size, hash, text: f.content !== null });
  }
  return files;
}

function newId(at: number): string {
  const time = new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  return `${time}-${Math.random().toString(36).slice(2, 6).padEnd(4, "0")}`;
}

/** The latest time given out: two checkpoints in one millisecond keep their order. */
let last = 0;
const now = () => (last = Math.max(Date.now(), last + 1));

const save = (folderName: string, c: Checkpoint) =>
  folder.write(jsonOf(folderName, c.id), JSON.stringify(c));

/** A plugin's checkpoints, the newest first. `broken`: one couldn't be read. */
async function readAll(folderName: string): Promise<{ list: Checkpoint[]; broken: boolean }> {
  const entries = await folder.list(homeOf(folderName)).catch(() => []);
  const list: Checkpoint[] = [];
  let broken = false;
  for (const e of entries) {
    if (e.kind !== "file" || !e.path.endsWith(".json") || e.path === logOf(folderName)) continue;
    try {
      const c = JSON.parse(await folder.readText(e.path)) as Checkpoint;
      const moved = `${homeOf(folderName)}/${c.id}`;
      // Written before the plugin was moved: without it, that never happened.
      if (c.files === null && !entries.some((d) => d.kind === "dir" && d.path === moved)) continue;
      if (typeof c.id === "string" && typeof c.at === "number") list.push(c);
    } catch {
      broken = true;
    }
  }
  list.sort((a, b) => b.at - a.at);
  return { list, broken };
}

export const checkpointsOf = async (folderName: string): Promise<Checkpoint[]> =>
  (await readAll(folderName)).list;

/**
 * Lets the oldest go when there are too many, and the contents nothing needs any more. The one
 * that is being restored or undone (`inUse`) stays.
 */
async function tidy(folderName: string, inUse?: string): Promise<void> {
  const { list, broken } = await readAll(folderName);
  const old = list.slice(MOST_CHECKPOINTS).filter((c) => c.id !== inUse);
  if (old.length === 0) return;
  for (const c of old) {
    await folder.delete(jsonOf(folderName, c.id));
    if (c.files === null) await folder.delete(`${homeOf(folderName)}/${c.id}`);
  }
  // One that can't be read may still need its contents.
  if (broken) return;
  const needed = new Set(
    list
      .filter((c) => !old.includes(c))
      .flatMap((c) => [...(c.files ?? []), ...(c.after ?? [])].map((f) => f.hash)),
  );
  for (const b of await folder.list(`${homeOf(folderName)}/blobs`)) {
    if (!needed.has(b.path.split("/").at(-1) ?? "")) await folder.delete(b.path);
  }
}

/** Keeps contents under their names; those that are there already aren't written again. */
async function keeper(folderName: string) {
  const there = new Map(
    (await folder.list(`${homeOf(folderName)}/blobs`).catch(() => [])).map((e) => [
      e.path.split("/").at(-1) ?? "",
      e.size,
    ]),
  );
  return async (content: string | Uint8Array): Promise<string> => {
    const bytes = bytesOf(content);
    const hash = sha256(bytes);
    // Another size: writing it was cut short.
    if (there.get(hash) !== bytes.length) {
      await folder.write(blobOf(folderName, hash), content);
      there.set(hash, bytes.length);
    }
    return hash;
  };
}

/** Saves a plugin as it is now. Throws when it can't: then nothing should be changed. */
export async function snapshot(
  folderName: string,
  plugin: Loaded,
  about: About,
  inUse?: string,
): Promise<Checkpoint> {
  const files = await filesOf(folderName, plugin, await keeper(folderName));
  const at = now();
  const c: Checkpoint = { id: newId(at), at, ...about, files, dirs: plugin.dirs };
  await save(folderName, c);
  await tidy(folderName, inUse).catch(() => undefined);
  return c;
}

/** Moves a whole plugin (at `from`) into a checkpoint. */
export async function moveAway(folderName: string, from: string, about: About): Promise<void> {
  const at = now();
  const c: Checkpoint = { id: newId(at), at, ...about, files: null, dirs: [] };
  await save(folderName, c);
  try {
    await folder.rename(from, `${homeOf(folderName)}/${c.id}`);
  } catch (e) {
    await folder.delete(jsonOf(folderName, c.id)).catch(() => undefined);
    throw e;
  }
  await tidy(folderName).catch(() => undefined);
}

/** Takes a checkpoint back that nothing came after. */
export const discard = (folderName: string, c: Checkpoint): Promise<void> =>
  folder.delete(jsonOf(folderName, c.id));

/** What a checkpoint is, in words. */
export function nameOf(c: Checkpoint): string {
  switch (c.kind) {
    case "ai":
      return `Before “${c.label}”`;
    case "undo":
      return `Before undoing “${c.label}”`;
    case "restore":
      return "Before an earlier checkpoint was restored";
    case "replace":
      return "Before it was replaced from a ZIP file";
    case "delete":
      return "When it was deleted";
    default:
      return `Before ${c.label}`;
  }
}

/** Notes how the AI left a file (null: deleted). */
export async function noteAfter(
  folderName: string,
  c: Checkpoint,
  path: string,
  content: string | null,
): Promise<void> {
  const hash = content === null ? null : await (await keeper(folderName))(content);
  c.after = [...(c.after ?? []).filter((a) => a.path !== path), { path, hash }];
  await save(folderName, c);
}

/** Notes which of the AI's files were put back. */
export async function noteUndone(
  folderName: string,
  c: Checkpoint,
  paths: string[],
): Promise<void> {
  await save(folderName, { ...c, undone: [...new Set([...(c.undone ?? []), ...paths])] });
}

/** The AI's files that weren't put back yet. */
export const openPaths = (c: Checkpoint): string[] =>
  (c.after ?? []).map((a) => a.path).filter((p) => !c.undone?.includes(p));

/**
 * The AI change that Undo takes back: the last one that is still there. Before a restore or a
 * replacement the plugin was another one, so it goes no further back than that.
 */
export function undoable(list: Checkpoint[]): Checkpoint | null {
  for (const c of list) {
    if (["restore", "replace", "delete"].includes(c.kind)) return null;
    if (c.kind === "ai" && openPaths(c).length > 0) return c;
  }
  return null;
}

async function readBlob(folderName: string, hash: string, path: string, text: boolean) {
  const at = blobOf(folderName, hash);
  const content = text ? await folder.readText(at) : await folder.readBytes(at);
  if (hashOf(content) !== hash) {
    throw new Error(`The checkpoint's copy of ${path} is damaged.`);
  }
  return content;
}

/** The files of a checkpoint, with a way to read each. */
async function contentsOf(folderName: string, c: Checkpoint) {
  if (c.files) {
    return {
      files: c.files,
      dirs: c.dirs,
      read: (f: SavedFile) => readBlob(folderName, f.hash ?? "", f.path, f.text),
    };
  }
  const at = `${homeOf(folderName)}/${c.id}`;
  const plugin = await loadPlugin(at);
  const texts = new Map(plugin.list.map((f) => [f.path, f.content]));
  return {
    files: await filesOf(at, plugin),
    dirs: plugin.dirs,
    read: async (f: SavedFile) => texts.get(f.path) ?? (await folder.readBytes(`${at}/${f.path}`)),
  };
}

/** What an AI change did to these files (all that weren't put back): before and after. */
export async function changesOf(
  folderName: string,
  c: Checkpoint,
  paths: string[] = (c.after ?? []).map((a) => a.path),
): Promise<Change[]> {
  const out: Change[] = [];
  for (const a of c.after ?? []) {
    if (!paths.includes(a.path)) continue;
    const f = c.files?.find((x) => x.path === a.path);
    out.push({
      path: a.path,
      before: f?.hash ? ((await readBlob(folderName, f.hash, f.path, true)) as string) : null,
      after: a.hash ? ((await readBlob(folderName, a.hash, a.path, true)) as string) : null,
    });
  }
  return out;
}

/** What restoring a checkpoint would change, compared with the plugin now. */
export interface Preview {
  /** Text files that come, go or change. */
  changes: Change[];
  /** The same for files that aren't text. */
  others: string[];
}

export async function preview(
  folderName: string,
  c: Checkpoint,
  plugin: Loaded | null,
): Promise<Preview> {
  const then = await contentsOf(folderName, c);
  const out: Preview = { changes: [], others: [] };
  const list = plugin?.list ?? [];
  for (const f of then.files) {
    const mine = list.find((x) => x.path === f.path);
    if (f.hash === null) continue;
    const text = f.text && (!mine || mine.content !== null);
    if (!text) {
      const same =
        mine &&
        mine.content === null &&
        mine.size === f.size &&
        f.size <= MOST_BYTES &&
        sha256(await folder.readBytes(`${folderName}/${f.path}`)) === f.hash;
      if (!same) out.others.push(f.path);
      continue;
    }
    const content = (await then.read(f)) as string;
    if (mine?.content !== content) {
      out.changes.push({ path: f.path, before: mine?.content ?? null, after: content });
    }
  }
  for (const x of list) {
    if (then.files.some((f) => f.path === x.path)) continue;
    if (x.content === null) out.others.push(x.path);
    else out.changes.push({ path: x.path, before: x.content, after: null });
  }
  out.changes.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

type Contents = Awaited<ReturnType<typeof contentsOf>>;

/** Makes the plugin's folder, which has `from` in it, have `to`. */
async function apply(
  folderName: string,
  from: { files: SavedFile[]; dirs: string[] },
  to: Contents,
): Promise<void> {
  // Deleting comes first: on Windows `Style.css` and `style.css` are the same file.
  for (const f of from.files) {
    if (f.hash !== null && !to.files.some((t) => t.path === f.path)) {
      await folder.delete(`${folderName}/${f.path}`);
    }
  }
  for (const d of [...from.dirs].sort((a, b) => b.length - a.length)) {
    if (to.dirs.includes(d)) continue;
    // Only when it is really empty: some files aren't in checkpoints (`.git`).
    const inside = await folder.list(`${folderName}/${d}`).catch(() => null);
    if (inside?.length === 0) await folder.delete(`${folderName}/${d}`);
  }
  for (const f of to.files) {
    if (f.hash === null || from.files.some((x) => x.path === f.path && x.hash === f.hash)) continue;
    await folder.write(`${folderName}/${f.path}`, await to.read(f));
  }
  for (const d of to.dirs) {
    if (!from.dirs.includes(d)) await folder.mkdir(`${folderName}/${d}`);
  }
}

/**
 * Brings a checkpoint back into a plugin that is there. The plugin as it is now becomes a
 * checkpoint first, and is put back when something fails halfway. Returns the files that were
 * too large for the checkpoint: they are as they were.
 */
export async function restore(
  folderName: string,
  c: Checkpoint,
  about: Omit<About, "kind">,
): Promise<string[]> {
  const to = await contentsOf(folderName, c);
  // Every content is read before anything is touched, so a damaged one changes nothing.
  for (const f of to.files) if (f.hash !== null) await to.read(f);
  const safe = await snapshot(
    folderName,
    await loadPlugin(folderName),
    { ...about, kind: "restore" },
    c.id,
  );
  try {
    await apply(folderName, { files: safe.files ?? [], dirs: safe.dirs }, to);
  } catch (e) {
    try {
      const half = await loadPlugin(folderName);
      await apply(
        folderName,
        { files: await filesOf(folderName, half), dirs: half.dirs },
        await contentsOf(folderName, safe),
      );
    } catch {
      throw new Error(
        `${message(e)} Only a part was restored. How it was before is the newest checkpoint: restore that one.`,
      );
    }
    throw new Error(`${message(e)} Nothing was changed.`);
  }
  return to.files.filter((f) => f.hash === null).map((f) => f.path);
}

/** Brings back a plugin whose folder is gone. */
export async function revive(folderName: string, c: Checkpoint): Promise<void> {
  if (c.files === null) {
    // Moved back as a whole. The checkpoint stays, with copies of the files.
    await folder.rename(`${homeOf(folderName)}/${c.id}`, folderName);
    try {
      const plugin = await loadPlugin(folderName);
      const files = await filesOf(folderName, plugin, await keeper(folderName));
      await save(folderName, { ...c, files, dirs: plugin.dirs });
    } catch {
      // Then it isn't a checkpoint any more; the plugin itself is back.
    }
    return;
  }
  const to = await contentsOf(folderName, c);
  const fresh = incoming(folderName);
  try {
    await folder.delete(fresh).catch(() => undefined);
    await folder.mkdir(fresh);
    for (const f of to.files) {
      if (f.hash !== null) await folder.write(`${fresh}/${f.path}`, await to.read(f));
    }
    for (const d of to.dirs) await folder.mkdir(`${fresh}/${d}`);
    await folder.rename(fresh, folderName);
  } catch (e) {
    await folder.delete(fresh).catch(() => undefined);
    throw e;
  }
}

/** A plugin that is gone but has checkpoints. */
export interface Gone {
  folderName: string;
  newest: Checkpoint;
}

export async function gonePlugins(existing: string[]): Promise<Gone[]> {
  const out: Gone[] = [];
  for (const e of await folder.list(HOME).catch(() => [])) {
    const folderName = e.path.slice(HOME.length + 1);
    // Windows doesn't tell upper from lower case in names.
    if (e.kind !== "dir" || existing.some((x) => x.toLowerCase() === folderName.toLowerCase())) {
      continue;
    }
    const newest = (await checkpointsOf(folderName))[0];
    if (newest) out.push({ folderName, newest });
  }
  return out.sort((a, b) => b.newest.at - a.newest.at);
}

/** Deletes a plugin's checkpoints, for good. */
export const forget = (folderName: string): Promise<void> => folder.delete(homeOf(folderName));
