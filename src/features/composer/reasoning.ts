import type { ModelInfo } from "@/bindings";
import { choiceLabel, currentChoice, reasoningChoices } from "@/features/models/models";
import { useUi } from "@/stores/ui";

/** The level the composer uses with this model now, for the model pill (`null`: none). */
export function useReasoningLabel(model: ModelInfo | undefined): string | null {
  const thinking = useUi((s) => s.thinking);
  const effort = useUi((s) => s.effort);
  const caps = model?.capabilities;
  if (!caps || reasoningChoices(caps).length === 0) return null;
  const choice = currentChoice(caps, thinking, effort);
  return choice === "off" ? "No thinking" : choiceLabel(choice);
}
