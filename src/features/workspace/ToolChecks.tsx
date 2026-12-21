import { useEffect, useRef, type ReactNode } from "react";
import { LevelGrantList } from "@/features/tools/GrantList";
import { useToolChecks } from "@/features/tools/queries";
import { useToolCheckFocus } from "./store";

/**
 * **Allowed in this chat** (Phase 49, in place of Phase 35's Tool Checks): the tools and
 * connectors this chat lets run without asking, from approval cards, each with a remove
 * button. What the chat may use at all, and how much it asks, is the composer's permissions
 * menu.
 */
export function ToolChecks({
  id,
  wrap,
}: {
  id: string;
  wrap: (title: string, aside: ReactNode, body: ReactNode) => ReactNode;
}) {
  const { data } = useToolChecks(id);
  const focus = useToolCheckFocus();
  const focusKey =
    focus.conversationId === id && focus.toolUseId
      ? (data?.rows.find((r) => r.toolUseIds.includes(focus.toolUseId ?? ""))?.toolKey ?? null)
      : null;
  const listRef = useRef<HTMLDivElement>(null);
  const handled = useRef(0);

  // A click on a tool line's Auto mark: scroll here (to the tool's row when it has one).
  useEffect(() => {
    if (focus.conversationId !== id || handled.current === focus.nonce) return;
    handled.current = focus.nonce;
    const scroll = (tries: number) => {
      const row = focusKey
        ? listRef.current?.querySelector(`[data-tool-check="${CSS.escape(focusKey)}"]`)
        : null;
      const el = row ?? listRef.current;
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      else if (tries > 0) setTimeout(() => scroll(tries - 1), 16);
    };
    scroll(10);
  }, [focusKey, focus.nonce, focus.conversationId, id]);

  return wrap(
    "Allowed in this chat",
    null,
    <div ref={listRef} className="flex flex-col gap-2">
      <LevelGrantList
        level="chat"
        id={id}
        label="Allowed in this chat"
        highlight={focusKey}
        empty="Nothing yet. Choose “Allow for this chat” on an approval card to let a tool run without asking."
      />
      {data?.projectId && (
        <p className="text-xs text-fg-subtle">
          Tools allowed for the project “{data.projectName}” are on its page.
        </p>
      )}
    </div>,
  );
}
