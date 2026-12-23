import type { SceneNode, SceneObject } from "@/gameframe/protocol";

/** A line of the tree as it is shown. */
export interface TreeRow {
  /** Stays the same while the game runs. */
  key: string;
  node: SceneNode;
  depth: number;
  /** It has something under it that is listed. */
  parent: boolean;
  open: boolean;
}

const keyOf = (n: SceneNode) => (n.group ? `group-${n.id}` : String(n.id));

/** What starts open: the scenes and the folders in them, not models and their parts. */
const startsOpen = (n: SceneNode) =>
  !n.group && (n.depth === 0 || (n.depth === 1 && !n.file && !n.entity && n.triangles > 0));

/**
 * The lines to show. `toggled`: what the user opened or closed. `reveal`: an object whose
 * parents are open. With `search`, every object whose name, type, file or entity has the words,
 * without the ones around them.
 */
export function treeRows(
  nodes: SceneNode[],
  toggled: Record<string, boolean>,
  reveal: number | null,
  search: string,
): TreeRow[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    return nodes
      .filter((n) => {
        const text = `${n.name} ${n.type} ${n.file ?? ""} ${n.entity?.id ?? ""}`.toLowerCase();
        return !n.group && words.every((w) => text.includes(w));
      })
      .map((node) => ({ key: keyOf(node), node, depth: 0, parent: false, open: false }));
  }
  const shown = new Set<string>();
  if (reveal !== null) for (const n of parentsOf(nodes, reveal)) shown.add(keyOf(n));
  const rows: TreeRow[] = [];
  /** Lines below this depth are inside something closed. */
  let hidden = Infinity;
  nodes.forEach((node, i) => {
    if (node.depth > hidden) return;
    hidden = Infinity;
    const key = keyOf(node);
    const parent = (nodes[i + 1]?.depth ?? 0) > node.depth;
    const open = parent && (shown.has(key) || (toggled[key] ?? startsOpen(node)));
    if (parent && !open) hidden = node.depth;
    rows.push({ key, node, depth: node.depth, parent, open });
  });
  return rows;
}

/** The lines an object is under, from the scene down. */
export function parentsOf(nodes: SceneNode[], id: number): SceneNode[] {
  const at = nodes.findIndex((n) => !n.group && n.id === id);
  const out: SceneNode[] = [];
  let depth = nodes[at]?.depth ?? 0;
  for (let i = at - 1; i >= 0 && depth > 0; i--) {
    const n = nodes[i];
    if (n && n.depth < depth) {
      out.unshift(n);
      depth = n.depth;
    }
  }
  return out;
}

/** The line to mark for an object: its own, or that of the nearest thing around it. */
export function markedLine(nodes: SceneNode[], object: SceneObject | null): number | null {
  if (!object) return null;
  const listed = new Set(nodes.filter((n) => !n.group).map((n) => n.id));
  const near = [object.id, ...object.path.map((p) => p.id).reverse()].find((id) => listed.has(id));
  return near ?? null;
}

/** What is needed to find an object again after the game was loaded anew. */
export type Again = Pick<SceneObject, "name" | "type"> & {
  entity?: SceneObject["entity"];
};

/** The object that was selected before, in the scene of the page that runs now. */
export function findAgain(nodes: SceneNode[], was: Again): SceneNode | undefined {
  const { entity } = was;
  if (entity) {
    // An enemy and the place it starts from can stand for one entity: the one to see wins.
    return nodes
      .filter((n) => !n.group && n.entity?.id === entity.id && n.entity.scene === entity.scene)
      .sort((a, b) => b.triangles - a.triangles)[0];
  }
  const same = nodes.filter((n) => !n.group && n.name === was.name && n.type === was.type);
  return same.length === 1 ? same[0] : undefined;
}

export const number = (n: number) => String(Math.round(n * 1000) / 1000 + 0);
export const metres = (v: readonly number[]) => `${v.map(number).join(" × ")} m`;

/** An object as text in a message, so "make this one taller" is clear. */
export function reference(o: SceneObject): string {
  const parts = [`“${o.name}” (${o.type})`];
  const around = o.path.map((p) => p.name).join(" › ");
  if (around) parts.push(`in ${around}`);
  parts.push(`at ${o.position.map(number).join(", ")}`);
  if (o.size) parts.push(`${metres(o.size)} (width, height, depth)`);
  if (o.file) parts.push(`model ${o.file}`);
  if (o.entity) {
    parts.push(
      `${o.holder === undefined ? "entity" : "part of entity"} “${o.entity.id}” in ${o.entity.scene}`,
    );
  }
  return `[In the game: ${parts.join("; ")}]`;
}
