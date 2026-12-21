import { X } from "lucide-react";
import type { GrantLevel } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { Tooltip } from "@/components/ui/Tooltip";
import { grantLabel } from "@/features/workspace/grants";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { useLevelGrants, useSetToolGrant } from "./queries";

/**
 * Tools and connectors allowed on one level (Phase 35; Phase 49 dropped "everywhere"): a
 * chat's (its details panel) or a project's (its page), each with its state and a remove
 * button. Grants come from approval cards ("Allow for this chat", "for this project").
 */
export function LevelGrantList({
  level,
  id,
  label,
  empty,
  highlight = null,
}: {
  level: GrantLevel;
  /** The chat's or the project's id. */
  id: string | null;
  label: string;
  empty: string;
  /** A unit to mark (the shortcut from a tool line's Auto mark). */
  highlight?: string | null;
}) {
  const { data, error } = useLevelGrants(level, id);
  const set = useSetToolGrant();
  if (error) return <p className="text-sm text-danger">{errorMessage(error)}</p>;
  const grants = data ?? [];
  if (grants.length === 0) return <p className="text-sm text-fg-subtle">{empty}</p>;
  return (
    <ul aria-label={label} className="flex flex-col">
      {grants.map((g) => {
        const name = g.unit === "*" ? "All tools" : grantLabel(g.unit);
        return (
          <li
            key={g.unit}
            data-tool-check={g.unit}
            className={cn(
              "flex items-center gap-2 rounded-lg px-1 py-1",
              highlight === g.unit && "bg-accent-soft",
            )}
          >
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
                  {
                    unit: g.unit,
                    level,
                    state: null,
                    conversationId: level === "chat" ? id : null,
                    projectId: level === "project" ? id : null,
                  },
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
