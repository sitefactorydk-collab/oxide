import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { commands, type ReportContext, type ReportDraft, type ReportKind } from "@/bindings";
import { unwrap } from "@/lib/api";

export const reportKeys = {
  all: ["reports"] as const,
  target: ["reports", "target"] as const,
  context: (chatId: string | null) => ["reports", "context", chatId] as const,
  list: ["reports", "list"] as const,
  status: (n: number) => ["reports", "status", n] as const,
};

/**
 * The repository reports go to and the signed-in accounts, read again each time the dialog
 * opens (`session`): signing in or out in Settings → Accounts → GitHub happens elsewhere.
 */
export function useReportTarget(session = 0) {
  return useQuery({
    queryKey: [...reportKeys.target, session],
    queryFn: () => unwrap(commands.reportTarget()),
  });
}

/** What can be attached (read fresh each time the dialog opens). */
export function useReportContext(chatId: string | null, session: number) {
  return useQuery({
    queryKey: [...reportKeys.context(chatId), session],
    queryFn: () => unwrap(commands.reportContext(chatId)),
  });
}

/** The reports sent from this Oxide. */
export function useSentReports() {
  return useQuery({
    queryKey: reportKeys.list,
    queryFn: () => unwrap(commands.reportList()),
  });
}

/** A sent report's state on GitHub. */
export function useReportStatus(number: number) {
  return useQuery({
    queryKey: reportKeys.status(number),
    queryFn: () => unwrap(commands.reportStatus(number)),
  });
}

export function useSendReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { draft: ReportDraft; context: ReportContext; account: string | null }) =>
      unwrap(commands.reportSend(v.draft, v.context, v.account)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: reportKeys.list }),
  });
}

export function useWriteUp() {
  return useMutation({
    mutationFn: (v: { kind: ReportKind; description: string; model: string }) =>
      unwrap(commands.reportDraft(v.kind, v.description, v.model)),
  });
}

/** The issue's text as it will be sent (built by the backend). */
export function useReportPreview(draft: ReportDraft, context: ReportContext | undefined) {
  return useQuery({
    queryKey: ["reports", "preview", draft, context],
    queryFn: () => (context ? commands.reportPreview(draft, context) : Promise.resolve("")),
    enabled: !!context,
    // Keep the last text while a tick or an edit makes the next one.
    placeholderData: keepPreviousData,
  });
}

/** “Version and system info” as attached (the same lines as the backend writes). */
export function systemText(ctx: ReportContext): string {
  const lines = [`Oxide: ${ctx.version}`, `OS: ${ctx.os}`, `Architecture: ${ctx.arch}`];
  if (ctx.providerKind) lines.push(`Provider: ${ctx.providerKind}`);
  if (ctx.model) lines.push(`Model: ${ctx.model}`);
  return lines.join("\n");
}

/** The model's name without its provider (“gemma-4-12b”). */
export function modelName(id: string): string {
  return id.includes("/") ? id.slice(id.indexOf("/") + 1) : id;
}
