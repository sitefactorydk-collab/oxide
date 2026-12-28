import { useNavigate } from "react-router";
import type { Artifact } from "@/bindings";
import { useArtifactPanel } from "@/features/artifacts/store";

/** Opens an artifact: its chat, with the panel beside it. */
export function useOpenArtifact(): (a: Artifact) => void {
  const navigate = useNavigate();
  const open = useArtifactPanel((s) => s.open);
  return (a) => {
    open(a.conversationId, a.id);
    navigate(`/chat/${a.conversationId}`);
  };
}
