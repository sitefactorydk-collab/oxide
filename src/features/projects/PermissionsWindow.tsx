import type { CapabilityLevel } from "@/bindings";
import { Tooltip } from "@/components/ui/Tooltip";
import {
  CAPABILITY_HINTS,
  CAPABILITY_LABELS,
  LEVEL_LABELS,
  levelsFor,
  useCapabilityRows,
  useSetProjectCapability,
} from "@/features/permissions/capabilities";
import { LevelGrantList } from "@/features/tools/GrantList";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";
import { Modal } from "./ProjectDialogs";

/** The project's permissions: what its chats may use, and the tools allowed in all of them. */
export function PermissionsWindow({
  projectId,
  template,
  open,
  onOpenChange,
}: {
  projectId: string;
  template?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="window"
      title="Permissions"
      description={`What chats in ${template ? "a project made from this template" : "this project"} may use. A chat can still set its own.`}
    >
      <div className="-mx-3 min-h-0 overflow-y-auto px-3">
        <ProjectCapabilities projectId={projectId} />
        <h3 className="mb-1 mt-6 text-sm font-medium text-fg-muted">
          {template ? "Allowed tools" : "Allowed in this project"}
        </h3>
        <LevelGrantList
          level="project"
          id={projectId}
          label={template ? "Allowed tools" : "Allowed in this project"}
          empty={
            template
              ? "Nothing. Tools allowed in a project come along when you save it as a template."
              : "Nothing yet. Choose “Allow for this project” on an approval card in one of its chats."
          }
        />
      </div>
    </Modal>
  );
}

/**
 * What every chat in the project may use (Phase 49): each capability's level for the project,
 * or the default for new chats. A chat can still set its own in its permissions menu.
 */
function ProjectCapabilities({ projectId }: { projectId: string }) {
  const { data } = useCapabilityRows(undefined, projectId);
  const set = useSetProjectCapability(projectId);
  return (
    <ul aria-label="What chats in this project may use" className="flex flex-col gap-1">
      {(data ?? []).map((r) => (
        <li key={r.capability} className="flex items-center justify-between gap-2">
          <Tooltip label={CAPABILITY_HINTS[r.capability]}>
            <span className="min-w-0 truncate text-base text-fg">
              {CAPABILITY_LABELS[r.capability]}
            </span>
          </Tooltip>
          <select
            aria-label={`${CAPABILITY_LABELS[r.capability]} in this project`}
            value={r.projectLevel ?? ""}
            onChange={(e) =>
              set.mutate(
                {
                  capability: r.capability,
                  level: (e.target.value || null) as CapabilityLevel | null,
                },
                { onError: (err) => toast(errorMessage(err), "error") },
              )
            }
            className="h-8 rounded-lg border border-line bg-raised px-2 text-sm"
          >
            <option value="">Default ({LEVEL_LABELS[r.defaultLevel]})</option>
            {levelsFor(r.capability, "project").map((l) => (
              <option key={l} value={l}>
                {LEVEL_LABELS[l]}
              </option>
            ))}
          </select>
        </li>
      ))}
    </ul>
  );
}
