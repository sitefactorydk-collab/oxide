import {
  CAPABILITY_LABELS,
  CAPABILITY_SHORT,
  LEVEL_LABELS,
  useCapabilityRows,
} from "@/features/permissions/capabilities";
import { useLevelGrants } from "@/features/tools/queries";
import { count } from "./knowledge";

/** What a project's permissions are, in a few words (`note`) and in full (`hint`). */
export function usePermissionNote(projectId: string) {
  const rows = useCapabilityRows(undefined, projectId);
  const grants = useLevelGrants("project", projectId);
  const set = (rows.data ?? []).filter((r) => r.projectLevel !== null);
  const say = (names: typeof CAPABILITY_LABELS) =>
    set.map((r) => `${names[r.capability]}: ${LEVEL_LABELS[r.projectLevel ?? r.level]}`);
  const allowed = (grants.data ?? []).filter((g) => g.state === "allowed").length;
  const asks = (grants.data ?? []).length - allowed;
  const tools = [
    allowed > 0 && `${count(allowed, "tool")} allowed`,
    asks > 0 && count(asks, "tool asks", "tools ask"),
  ].filter(Boolean);
  // Little fits beside the name: one level by name, and with it only how many tools.
  const note = [
    ...(set.length > 1 ? [`${set.length} changed`] : say(CAPABILITY_SHORT)),
    ...(set.length > 0 && tools.length > 0 ? [count(allowed + asks, "tool")] : tools),
  ];
  return {
    known: !!rows.data && !!grants.data,
    /** Something differs from the defaults. */
    set: note.length > 0,
    note: note.join(" · ") || "Default",
    hint: [...say(CAPABILITY_LABELS), ...tools].join(" · ") || "Default",
    error: rows.error ?? grants.error,
  };
}
