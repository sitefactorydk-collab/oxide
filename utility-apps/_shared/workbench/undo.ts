/** Taking back what the AI changed without losing what the user edited since. */
import { withoutChange } from "./diff";
import type { Change, PluginFile } from "./types";

/**
 * A file the AI changed and the user edited afterwards. `merged` is the file without the AI's
 * lines but with the user's (`draft`: the same for unsaved edits); null when both changed the
 * same lines, or the file came or went, so the two can't be told apart.
 */
export interface EditedSince {
  path: string;
  merged: { saved: string; draft?: string } | null;
}

/** The files that are no longer as the AI left them, or have unsaved edits. */
export function editedSince(
  changes: Change[],
  list: PluginFile[],
  drafts: Record<string, string>,
): EditedSince[] {
  const out: EditedSince[] = [];
  for (const c of changes) {
    const now = list.find((f) => f.path === c.path);
    const draft = drafts[c.path];
    // Gone or there again since: also the user's doing.
    const same = now ? now.content === c.after : c.after === null;
    if (same && draft === undefined) continue;
    let merged: EditedSince["merged"] = null;
    if (c.before !== null && c.after !== null && now && now.content !== null) {
      const saved = withoutChange(c.before, c.after, now.content);
      const typed = draft === undefined ? undefined : withoutChange(c.before, c.after, draft);
      if (saved !== null && typed !== null) merged = { saved, draft: typed };
    }
    out.push({ path: c.path, merged });
  }
  return out;
}
