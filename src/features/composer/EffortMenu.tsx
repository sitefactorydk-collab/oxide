import { TriangleAlert } from "lucide-react";
import type { ModelInfo } from "@/bindings";
import {
  MenuRadioGroup,
  MenuRadioItem,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from "@/components/ui/Menu";
import {
  choiceLabel,
  choiceState,
  currentChoice,
  reasoningChoices,
  type ReasoningChoice,
} from "@/features/models/models";
import { useUi } from "@/stores/ui";

/**
 * The model picker's Effort row: how much the model thinks, from "Thinking disabled" through
 * its effort levels. Replaces the composer's separate thinking switch and effort button.
 */
export function EffortSubmenu({ model }: { model: ModelInfo | undefined }) {
  const thinking = useUi((s) => s.thinking);
  const effort = useUi((s) => s.effort);
  const setReasoning = useUi((s) => s.setReasoning);
  const caps = model?.capabilities;
  if (!caps) return null;
  const choices = reasoningChoices(caps);
  if (choices.length === 0) return null;
  const current = currentChoice(caps, thinking, effort);
  return (
    <MenuSub>
      <MenuSubTrigger aria-label={`Effort: ${choiceLabel(current)}`}>
        <span className="flex-1">Effort</span>
        <span className="text-sm text-fg-subtle">{choiceLabel(current)}</span>
      </MenuSubTrigger>
      <MenuSubContent className="w-80">
        <p className="px-2.5 pb-1.5 pt-1 text-sm text-fg-muted">
          More effort means the model thinks longer: often better answers, but slower replies and
          more tokens.
        </p>
        <MenuRadioGroup
          value={current}
          onValueChange={(v) => {
            const next = choiceState(v as ReasoningChoice);
            setReasoning(next.thinking, next.effort);
          }}
        >
          {choices.map((c) => (
            <MenuRadioItem key={c} value={c}>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span>{choiceLabel(c)}</span>
                {c === caps.defaultEffort && (
                  <span className="rounded-md bg-sunken px-1.5 py-0.5 text-xs text-fg-muted">
                    Default
                  </span>
                )}
                {c === "max" && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-1.5 py-0.5 text-xs text-accent">
                    <TriangleAlert aria-hidden className="size-3" />
                    Slowest, most tokens
                  </span>
                )}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuSubContent>
    </MenuSub>
  );
}
