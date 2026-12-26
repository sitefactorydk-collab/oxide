import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  commands,
  type Capability,
  type CapabilityLevel,
  type CapabilityRow,
  type CapabilitySource,
} from "@/bindings";
import { useToolSwitches } from "@/features/mcp/chatTools";
import { DEFAULT_SETTINGS, useSettings } from "@/features/settings/queries";
import { unwrap } from "@/lib/api";

/**
 * Capabilities (Phase 49): what the AI may use in a chat, separate from how much it asks
 * (Manual or Auto). Each has a level for new chats (Settings), a project and a chat; the
 * narrowest that says something wins. Off means the model doesn't get its tools at all.
 */
export const CAPABILITIES: Capability[] = [
  "web",
  "browser",
  "chrome",
  "computer",
  "sandbox",
  "shell",
  "python",
];

export const CAPABILITY_LABELS: Record<Capability, string> = {
  web: "Web search & fetch",
  browser: "Browser",
  chrome: "Chrome",
  computer: "Computer use",
  sandbox: "Sandbox",
  shell: "Shell commands",
  python: "Python",
};

/** The same in one word, where there is little room. */
export const CAPABILITY_SHORT: Record<Capability, string> = {
  web: "Web",
  browser: "Browser",
  chrome: "Chrome",
  computer: "Computer",
  sandbox: "Sandbox",
  shell: "Shell",
  python: "Python",
};

/** One line on what each capability lets the AI do. */
export const CAPABILITY_HINTS: Record<Capability, string> = {
  web: "Search the web and read pages.",
  browser: "Oxide’s own browser, for reading pages and browsing tasks.",
  chrome: "Your own Chrome, through Oxide’s extension.",
  computer: "Your screen, mouse and keyboard (each chat and app asks first).",
  sandbox: "Commands in a Docker container for the chat.",
  shell: "Commands on this computer, in the folders you share (PowerShell on Windows).",
  python: "Python scripts on this computer, in Oxide’s own Python.",
};

export const LEVEL_LABELS: Record<CapabilityLevel, string> = {
  off: "Off",
  on: "On",
  limited: "Limited",
  full: "Full",
};

/** What Limited and Full mean (shell commands and Python). */
export const LEVEL_HINTS: Partial<Record<CapabilityLevel, string>> = {
  limited: "Risky commands and scripts are checked (Auto), or each one asks (Manual).",
  full: "Runs inside the shared folders without asking. Deleting, downloading and paths outside still stop.",
};

export const SOURCE_LABELS: Record<CapabilitySource, string> = {
  default: "default",
  project: "from project",
  chat: "this chat",
};

/** Shell commands and Python have Limited and Full instead of On. */
export function runsCode(c: Capability): boolean {
  return c === "shell" || c === "python";
}

/** The levels a capability can have where it's set (Full not as a default). */
export function levelsFor(
  c: Capability,
  scope: "defaults" | "project" | "chat",
): CapabilityLevel[] {
  if (!runsCode(c)) return ["off", "on"];
  return scope === "defaults" ? ["off", "limited"] : ["off", "limited", "full"];
}

export const capabilityKeys = {
  all: ["capabilities"] as const,
  of: (conversationId: string | undefined, projectId: string | null | undefined) =>
    ["capabilities", conversationId ?? "", projectId ?? ""] as const,
};

/** The capability rows of a saved chat, a project (`conversationId` undefined) or the defaults. */
export function useCapabilityRows(
  conversationId: string | undefined,
  projectId: string | null | undefined,
) {
  return useQuery({
    queryKey: capabilityKeys.of(conversationId, projectId),
    queryFn: () =>
      unwrap(
        commands.capabilities(conversationId ?? null, conversationId ? null : (projectId ?? null)),
      ),
  });
}

/** The rows when the backend hasn't answered yet: the defaults from Settings. */
function fallbackRows(defaults: Record<Capability, CapabilityLevel>): CapabilityRow[] {
  return CAPABILITIES.map((capability) => ({
    capability,
    level: defaults[capability],
    source: "default",
    defaultLevel: defaults[capability],
    projectLevel: null,
    chatLevel: null,
  }));
}

/**
 * A chat's capabilities as its permissions menu shows and changes them: a saved chat's own
 * levels, or (before the chat exists) the draft kept with the "+" menu's switches, over its
 * project's and the defaults. Changes apply at once (a running reply follows from its next
 * step).
 */
export function useChatCapabilities(
  conversationId: string | undefined,
  projectId: string | null | undefined,
) {
  const qc = useQueryClient();
  const settings = useSettings().data ?? DEFAULT_SETTINGS;
  const rows =
    useCapabilityRows(conversationId, projectId).data ?? fallbackRows(settings.capabilities);
  const switches = useToolSwitches(conversationId);
  const own = new Map(switches.tools.capabilities.map((s) => [s.capability, s.level]));
  const resolved: CapabilityRow[] = rows.map((r) => {
    const chatLevel = own.get(r.capability) ?? null;
    if (chatLevel !== null) return { ...r, chatLevel, level: chatLevel, source: "chat" };
    const base = r.projectLevel ?? r.defaultLevel;
    return {
      ...r,
      chatLevel: null,
      level: base,
      source: r.projectLevel !== null ? "project" : "default",
    };
  });
  const setLevel = (capability: Capability, level: CapabilityLevel | null) => {
    switches.setCapability(capability, level);
    void qc.invalidateQueries({ queryKey: capabilityKeys.all });
  };
  return { rows: resolved, setLevel };
}

/** Sets a project's level of a capability (`null` clears it). */
export function useSetProjectCapability(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { capability: Capability; level: CapabilityLevel | null }) =>
      unwrap(commands.setCapability(v.capability, v.level, null, projectId)),
    onSettled: () => void qc.invalidateQueries({ queryKey: capabilityKeys.all }),
  });
}
