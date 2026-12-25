/** Reading and writing plugins in the app's folder. */
import JSZip from "jszip";
import { folder, type FolderEntry } from "oxide";
import { bytesToText, cleanPath, isText, MAX_TEXT_BYTES, message, SKIPPED } from "./text";
import type { Item, Kind, PluginFile, PluginMeta } from "./types";

/**
 * An import is written to a folder of its own beside the plugins and then swapped in, with the
 * plugin it replaces set aside until that worked. These names start with a dot, so the browser
 * doesn't list them.
 */
export const incoming = (folderName: string) => `.oxide-new-${folderName}`;
const ASIDE = ".oxide-old-";
export const aside = (folderName: string) => `${ASIDE}${folderName}`;

/** `folder.list` returns at most this many entries. */
const MOST_ENTRIES = 5000;

/** A plugin as it is on the disk. */
export interface Loaded {
  /** Text files with their content, binary ones as `null`. */
  list: PluginFile[];
  dirs: string[];
  modified: number | null;
}

const newest = (entries: FolderEntry[]) =>
  entries.reduce<number | null>(
    (m, e) => (e.kind === "file" && (e.modified ?? 0) > (m ?? 0) ? e.modified : m),
    null,
  );

export async function loadPlugin(folderName: string): Promise<Loaded> {
  const entries = await folder.list(folderName, { depth: 12 });
  if (entries.length >= MOST_ENTRIES) {
    throw new Error(
      `${folderName} has more than ${MOST_ENTRIES.toLocaleString("en")} files. That is too many for this app.`,
    );
  }
  const cut = folderName.length + 1;
  const list: PluginFile[] = [];
  const dirs: string[] = [];
  for (const e of entries) {
    const path = e.path.slice(cut);
    if (!path || SKIPPED.test(path)) continue;
    if (e.kind === "dir") {
      dirs.push(path);
      continue;
    }
    const content = isText(path, e.size) ? await folder.readText(e.path).catch(() => null) : null;
    list.push({ path, content, size: e.size });
  }
  list.sort((a, b) => a.path.localeCompare(b.path));
  return { list, dirs, modified: newest(entries) };
}

/** What kind of plugin a folder has, and what it says about itself. */
export function itemOf(
  kinds: [Kind, ...Kind[]],
  folderName: string,
  files: PluginFile[],
  modified: number | null,
): Item {
  for (const kind of kinds) {
    const meta = kind.describe(folderName, files);
    if (meta.recognized) return { folderName, kind, meta, modified };
  }
  return { folderName, kind: kinds[0], meta: kinds[0].describe(folderName, files), modified };
}

/** A plugin for the browser: only the files that say what it is are read. */
async function readItem(kinds: [Kind, ...Kind[]], folderName: string): Promise<Item> {
  const entries = await folder.list(folderName, { depth: 3 });
  const cut = folderName.length + 1;
  const paths = entries.filter((e) => e.kind === "file").map((e) => e.path.slice(cut));
  const read: PluginFile[] = [];
  for (const path of new Set(kinds.flatMap((k) => k.metaFiles(paths)))) {
    const entry = entries.find((e) => e.path === `${folderName}/${path}`);
    if (!entry || entry.size > MAX_TEXT_BYTES) continue;
    read.push({
      path,
      content: await folder.readText(entry.path).catch(() => null),
      size: entry.size,
    });
  }
  return itemOf(kinds, folderName, read, newest(entries));
}

/**
 * Every plugin in the app's folder. A plugin set aside by a swap that was cut short (Oxide
 * closed, say) goes back first; one whose replacement is there is given to `leftOver`.
 */
export async function readItems(
  kinds: [Kind, ...Kind[]],
  leftOver: (folderName: string, from: string) => Promise<void>,
  swapping: () => boolean,
): Promise<Item[]> {
  let top = await folder.list("", { depth: 1 });
  const left = swapping()
    ? []
    : top.filter((e) => e.kind === "dir" && e.path.startsWith(ASIDE)).map((e) => e.path);
  for (const from of left) {
    const name = from.slice(ASIDE.length);
    if (top.some((t) => t.path === name)) await leftOver(name, from).catch(() => undefined);
    else await folder.rename(from, name);
  }
  if (left.length > 0) top = await folder.list("", { depth: 1 });
  const items: Item[] = [];
  for (const d of top) {
    if (d.kind === "dir" && !d.path.startsWith(".")) items.push(await readItem(kinds, d.path));
  }
  return items;
}

/**
 * Writes a plugin completely before it touches what is there: a write that fails (a full disk,
 * a locked file) leaves the old plugin as it was. With `replace` the old one is at
 * `aside(folderName)` afterwards.
 */
export async function swapIn(o: {
  folderName: string;
  noun: string;
  replace: boolean;
  /** Writes the new plugin's files into this folder. */
  write: (into: string) => Promise<void>;
}): Promise<void> {
  const fresh = incoming(o.folderName);
  const old = aside(o.folderName);
  let setAside = false;
  try {
    // Left over from an earlier import that was cut short.
    await folder.delete(fresh).catch(() => undefined);
    await o.write(fresh);
    if (o.replace) {
      await folder.rename(o.folderName, old);
      setAside = true;
    }
    await folder.rename(fresh, o.folderName);
  } catch (e) {
    await folder.delete(fresh).catch(() => undefined);
    if (!o.replace) throw e;
    if (setAside) {
      try {
        await folder.rename(old, o.folderName);
      } catch {
        throw new Error(
          `${message(e)} The old ${o.noun} is safe in the folder ${old}; Refresh puts it back.`,
        );
      }
    }
    throw new Error(`${message(e)} The ${o.noun} you have wasn't changed.`);
  }
}

// ---------------------------------------------------------------- ZIP files

export interface ImportFile {
  path: string;
  data: Uint8Array;
}

/** A ZIP's files without the one folder around everything (`top`), when it has one. */
export async function readZip(file: File): Promise<{ top: string | null; list: ImportFile[] }> {
  const zip = await JSZip.loadAsync(file);
  let list: ImportFile[] = [];
  for (const [path, entry] of Object.entries(zip.files)) {
    const clean = cleanPath(path);
    if (entry.dir || !clean || SKIPPED.test(clean)) continue;
    list.push({ path: clean, data: await entry.async("uint8array") });
  }
  if (list.length === 0) throw new Error("The ZIP file is empty.");
  const tops = new Set(list.map((f) => (f.path.includes("/") ? f.path.split("/")[0] : "")));
  let top: string | null = null;
  if (tops.size === 1 && !tops.has("")) {
    top = [...tops][0] ?? null;
    list = list.map((f) => ({ ...f, path: f.path.slice((top ?? "").length + 1) }));
  }
  return { top, list };
}

export const asPluginFiles = (list: ImportFile[]): PluginFile[] =>
  list.map((f) => ({
    path: f.path,
    content: isText(f.path, f.data.length) ? bytesToText(f.data) : null,
    size: f.data.length,
  }));

/** The installable ZIP of a plugin. */
export async function zipOf(
  kind: Kind,
  folderName: string,
  meta: PluginMeta,
  list: PluginFile[],
): Promise<Uint8Array> {
  const zip = new JSZip();
  const root = kind.zipRoot(meta, folderName);
  for (const f of list) {
    zip.file(
      root ? `${root}/${f.path}` : f.path,
      f.content !== null ? f.content : await folder.readBytes(`${folderName}/${f.path}`),
    );
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
