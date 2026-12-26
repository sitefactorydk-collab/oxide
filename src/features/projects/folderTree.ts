/** A folder of files that are known by their paths ("docs/PLAN.md"). */
export interface TreeFolder<F> {
  /** "" for the top. */
  path: string;
  name: string;
  folders: TreeFolder<F>[];
  files: Array<{ name: string; file: F }>;
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

/** Files by folder; folders by name, files in the order given. */
export function fileTree<F>(files: readonly F[], pathOf: (f: F) => string): TreeFolder<F> {
  const top: TreeFolder<F> = { path: "", name: "", folders: [], files: [] };
  const known = new Map<string, TreeFolder<F>>([["", top]]);
  for (const file of files) {
    const parts = pathOf(file).split("/");
    const name = parts.pop() ?? "";
    let at = top;
    for (const part of parts) {
      const path = at.path ? `${at.path}/${part}` : part;
      let next = known.get(path);
      if (!next) {
        next = { path, name: part, folders: [], files: [] };
        known.set(path, next);
        at.folders.push(next);
      }
      at = next;
    }
    at.files.push({ name, file });
  }
  for (const f of known.values()) f.folders.sort(byName);
  return top;
}

/** Every file in a folder, also in the folders inside it. */
export function filesIn<F>(folder: TreeFolder<F>): F[] {
  return [...folder.folders.flatMap(filesIn), ...folder.files.map((f) => f.file)];
}

/** The folder at `path`, or the nearest one above it that is (still) there. */
export function folderAt<F>(top: TreeFolder<F>, path: string): TreeFolder<F> {
  let at = top;
  for (const part of path ? path.split("/") : []) {
    const next = at.folders.find((f) => f.name === part);
    if (!next) break;
    at = next;
  }
  return at;
}

/** "docs/notes" → "docs"; "docs" → "". */
export function parentPath(path: string): string {
  return path.split("/").slice(0, -1).join("/");
}
