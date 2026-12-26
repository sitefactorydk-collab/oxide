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
