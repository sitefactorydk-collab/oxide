import { X } from "lucide-react";
import type { GrantLevel } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { Tooltip } from "@/components/ui/Tooltip";
import { unitLabel } from "@/features/workspace/toolCheckText";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";
import { useLevelGrants, useSetToolGrant } from "./queries";

/**
 * Tools and connectors set on one level (Phase 35): everywhere (Settings → Permissions) or for
 * a project (its page), each with its state and a remove button. A chat's own grants are
 * managed in its Tool Checks.
 */
export function LevelGrantList({
  level,
  id,
  label,
  empty,
}: {
  level: Exclude<GrantLevel, "chat">;
  id: string | null;
  label: string;
  empty: string;
}) {
  const { data, error } = useLevelGrants(level, id);
  const set = useSetToolGrant();
  if (error) return <p className="text-sm text-danger">{errorMessage(error)}</p>;
  const grants = data ?? [];
  if (grants.length === 0) return <p className="text-sm text-fg-subtle">{empty}</p>;
  return (
    <ul aria-label={label} className="flex flex-col">
      {grants.map((g) => {
        const name = unitLabel(g.unit);
        return (
          <li key={g.unit} className="flex items-center gap-2 rounded-lg px-1 py-1">
            <Tooltip label={g.unit}>
              <span className="min-w-0 flex-1 truncate text-base text-fg">{name}</span>
            </Tooltip>
            <span
              className={g.state === "allowed" ? "text-xs text-accent" : "text-xs text-fg-subtle"}
            >
              {g.state === "allowed" ? "Allowed" : "Ask"}
            </span>
            <IconButton
              size="sm"
              label={`Remove ${name}`}
              onClick={() =>
                set.mutate(
                  { unit: g.unit, level, state: null, projectId: id },
                  { onError: (e) => toast(errorMessage(e), "error") },
                )
              }
            >
              <X className="size-3.5" />
            </IconButton>
          </li>
        );
      })}
    </ul>
  );
}
