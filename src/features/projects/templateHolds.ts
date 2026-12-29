import type { ProjectTemplate } from "@/bindings";
import { count } from "./knowledge";

/** "Instructions · 3 files · 2 permissions"; "Empty" when it holds nothing. */
export function templateHolds(t: ProjectTemplate): string {
  return (
    [
      t.project.instructions !== "" && "Instructions",
      t.files > 0 && count(t.files, "file"),
      t.permissions > 0 && count(t.permissions, "permission"),
    ]
      .filter(Boolean)
      .join(" · ") || "Empty"
  );
}
