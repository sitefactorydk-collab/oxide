import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  commands,
  type ApprovalDecision,
  type GrantLevel,
  type GrantState,
  type SearchKeyKind,
  type WebSearchSettings,
} from "@/bindings";
import { unwrap } from "@/lib/api";

export const toolKeys = {
  usage: (conversationId: string) => ["tools", "usage", conversationId] as const,
  grants: (conversationId: string) => ["tools", "grants", conversationId] as const,
  /** Tool Checks of a chat (Phase 35). */
  checks: (conversationId: string) => ["tools", "checks", conversationId] as const,
  allChecks: ["tools", "checks"] as const,
  /** Grants saved on one level: everywhere, or a project's. */
  levelGrants: (level: GrantLevel, id: string | null) =>
    ["tools", "levelGrants", level, id ?? ""] as const,
  allLevelGrants: ["tools", "levelGrants"] as const,
  pending: ["tools", "pending"] as const,
  searchKeys: ["tools", "searchKeys"] as const,
};

/** Every tool call of a chat ("Used in this chat"). */
export function useToolUsage(conversationId: string) {
  return useQuery({
    queryKey: toolKeys.usage(conversationId),
    queryFn: () => unwrap(commands.toolUsage(conversationId)),
    enabled: conversationId !== "",
  });
}

/** Tools allowed for the rest of a chat. */
export function useChatGrants(conversationId: string) {
  return useQuery({
    queryKey: toolKeys.grants(conversationId),
    queryFn: () => unwrap(commands.chatToolGrants(conversationId)),
    enabled: conversationId !== "",
  });
}

export function useRevokeGrant(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (toolKey: string | null) =>
      unwrap(commands.revokeChatToolGrant(conversationId, toolKey)),
    onSuccess: (grants) => {
      qc.setQueryData(toolKeys.grants(conversationId), grants);
      void qc.invalidateQueries({ queryKey: toolKeys.checks(conversationId) });
    },
  });
}

/** Tool Checks (Phase 35): the tools a chat used, grouped by connector, with their states. */
export function useToolChecks(conversationId: string) {
  return useQuery({
    queryKey: toolKeys.checks(conversationId),
    queryFn: () => unwrap(commands.toolChecks(conversationId)),
    enabled: conversationId !== "",
  });
}

/** Grants saved for one chat or one project. */
export function useLevelGrants(level: GrantLevel, id: string | null) {
  return useQuery({
    queryKey: toolKeys.levelGrants(level, id),
    queryFn: () => unwrap(commands.listToolGrants(level, id)),
    enabled: (id ?? "") !== "",
  });
}

export interface GrantChange {
  /** `server/tool`, `builtin/<name>` or a connector `server/*`. */
  unit: string;
  level: GrantLevel;
  /** `null` clears the level. */
  state: GrantState | null;
  conversationId?: string | null;
  projectId?: string | null;
}

/** Sets or clears a grant; every chat's Tool Checks and the lists refresh. */
export function useSetToolGrant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (c: GrantChange) =>
      unwrap(
        commands.setToolGrant(
          c.unit,
          c.level,
          c.state,
          c.conversationId ?? null,
          c.projectId ?? null,
        ),
      ),
    onSettled: (_r, _e, c) => {
      void qc.invalidateQueries({ queryKey: toolKeys.allChecks });
      void qc.invalidateQueries({ queryKey: toolKeys.allLevelGrants });
      if (c.conversationId) {
        void qc.invalidateQueries({ queryKey: toolKeys.grants(c.conversationId) });
      }
    },
  });
}

/** Tool calls waiting for approval (for chats whose live reply this window didn't see). */
export function usePendingApprovals(enabled: boolean) {
  return useQuery({
    queryKey: toolKeys.pending,
    queryFn: () => unwrap(commands.pendingToolApprovals()),
    enabled,
  });
}

export function useAnswerApproval() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { conversationId: string; toolUseId: string; decision: ApprovalDecision }) =>
      unwrap(commands.answerToolApproval(v.conversationId, v.toolUseId, v.decision)),
    onSettled: (_r, _e, v) => {
      void qc.invalidateQueries({ queryKey: toolKeys.pending });
      if (v.decision === "allowChat" || v.decision === "allowProject") {
        void qc.invalidateQueries({ queryKey: toolKeys.grants(v.conversationId) });
        void qc.invalidateQueries({ queryKey: toolKeys.checks(v.conversationId) });
        // "Allow for this project" (Phase 49): the project's list.
        void qc.invalidateQueries({ queryKey: toolKeys.allLevelGrants });
      }
    },
  });
}

export function useSearchKeys() {
  return useQuery({
    queryKey: toolKeys.searchKeys,
    queryFn: () => unwrap(commands.webSearchKeys()),
  });
}

export function useSetSearchKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { service: SearchKeyKind; key: string | null }) =>
      unwrap(commands.setWebSearchKey(v.service, v.key)),
    onSuccess: (keys) => qc.setQueryData(toolKeys.searchKeys, keys),
  });
}

export function useTestSearch() {
  return useMutation({
    mutationFn: (v: { settings: WebSearchSettings; key: string | null }) =>
      unwrap(commands.testWebSearch(v.settings, v.key)),
  });
}
