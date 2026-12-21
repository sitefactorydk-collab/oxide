import type { QueryClient } from "@tanstack/react-query";
import type { Capability, CapabilityLevel, ChatTools } from "@/bindings";
import { mcpKeys, useChatTools, useSetChatTools } from "./queries";
import { EMPTY_TOOLS, useMcpUi } from "./store";

/**
 * The tool switches of the chat being written in: a saved chat's own, or (before the chat
 * exists) a draft that `applyDraftChatTools` saves once it's created.
 */
export function useToolSwitches(conversationId: string | undefined) {
  const saved = useChatTools(conversationId);
  const setSaved = useSetChatTools();
  const draft = useMcpUi((s) => s.draftTools);
  const setDraft = useMcpUi((s) => s.setDraftTools);
  const tools = conversationId ? saved.data : draft;

  const set = (next: Required<ChatTools>) => {
    if (conversationId) setSaved.mutate({ id: conversationId, tools: next });
    else setDraft(next);
  };

  const toggleServer = (server: string, on: boolean) =>
    set({
      ...tools,
      disabledServers: on
        ? tools.disabledServers.filter((s) => s !== server)
        : [...new Set([...tools.disabledServers, server])],
    });

  const toggleTool = (server: string, tool: string, on: boolean) => {
    const key = `${server}/${tool}`;
    set({
      ...tools,
      disabledTools: on
        ? tools.disabledTools.filter((t) => t !== key)
        : [...new Set([...tools.disabledTools, key])],
    });
  };

  /** The `artifact` tool ("Artifacts" in the "+" menu). */
  const artifactsOn = !tools.disabledBuiltins.includes("artifact");
  const toggleArtifacts = (on: boolean) =>
    set({
      ...tools,
      disabledBuiltins: on
        ? tools.disabledBuiltins.filter((b) => b !== "artifact")
        : [...new Set([...tools.disabledBuiltins, "artifact"])],
    });

  /**
   * The chat's own level of a capability (Phase 49; the permissions menu): `null` clears it,
   * so the project's or the default applies.
   */
  const setCapability = (capability: Capability, level: CapabilityLevel | null) =>
    set({
      ...tools,
      capabilities: [
        ...tools.capabilities.filter((c) => c.capability !== capability),
        ...(level === null ? [] : [{ capability, level }]),
      ],
    });

  /** `save_skill` ("Save skills" in the "+" menu): models may create and change skills. */
  const saveSkillsOn = !tools.disabledBuiltins.includes("save_skill");
  const toggleSaveSkills = (on: boolean) =>
    set({
      ...tools,
      disabledBuiltins: on
        ? tools.disabledBuiltins.filter((b) => b !== "save_skill")
        : [...new Set([...tools.disabledBuiltins, "save_skill"])],
    });

  /** `report_issue` ("Report bugs" in the "+" menu): models may file reports, always asking. */
  const reportsOn = !tools.disabledBuiltins.includes("report_issue");
  const toggleReports = (on: boolean) =>
    set({
      ...tools,
      disabledBuiltins: on
        ? tools.disabledBuiltins.filter((b) => b !== "report_issue")
        : [...new Set([...tools.disabledBuiltins, "report_issue"])],
    });

  /** Image, video and audio generation ("Generate media" in the "+" menu, when set up). */
  const generationOn = !tools.disabledBuiltins.includes("generation");
  const toggleGeneration = (on: boolean) =>
    set({
      ...tools,
      disabledBuiltins: on
        ? tools.disabledBuiltins.filter((b) => b !== "generation")
        : [...new Set([...tools.disabledBuiltins, "generation"])],
    });

  return {
    tools,
    generationOn,
    toggleGeneration,
    saveSkillsOn,
    toggleSaveSkills,
    reportsOn,
    toggleReports,
    setCapability,
    artifactsOn,
    toggleArtifacts,
    serverOn: (server: string) => !tools.disabledServers.includes(server),
    toolOn: (server: string, tool: string) => !tools.disabledTools.includes(`${server}/${tool}`),
    toggleServer,
    toggleTool,
  };
}

/** The draft switches of a chat not created yet, or `null` when everything is on. */
export function draftChatTools(): Required<ChatTools> | null {
  const draft = useMcpUi.getState().draftTools;
  const empty =
    draft.disabledServers.length === 0 &&
    draft.disabledTools.length === 0 &&
    draft.disabledBuiltins.length === 0 &&
    draft.capabilities.length === 0;
  return empty ? null : draft;
}

/**
 * A chat was just created with the draft switches (`startConversation` saved them before its
 * first reply): shows them as the chat's own and clears the draft.
 */
export function applyDraftChatTools(qc: QueryClient, conversationId: string): void {
  const draft = draftChatTools();
  if (draft === null) return;
  qc.setQueryData(mcpKeys.chatTools(conversationId), draft);
  useMcpUi.getState().setDraftTools(EMPTY_TOOLS);
}
