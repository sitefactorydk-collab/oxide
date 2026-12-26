import { matchPath, useLocation, useNavigate } from "react-router";
import { useEffect } from "react";
import { commands } from "@/bindings";
import { Toaster } from "@/components/ui/Toaster";
import { useBenchmarkEvents } from "@/features/benchmarks/queries";
import { useBrowserEvents } from "@/features/browser/queries";
import { useChromeEvents } from "@/features/chrome/queries";
import { useUpdateEvents } from "@/features/data/queries";
import { useChatEvents } from "@/features/chat/useChatEvents";
import { useDesktopActions } from "@/features/desktop/useDesktopActions";
import { McpAskDialog } from "@/features/mcp/McpAskDialog";
import { useMcpEvents } from "@/features/mcp/useMcpEvents";
import { usePythonEvents } from "@/features/python/queries";
import { useSandboxEvents } from "@/features/sandbox/queries";
import { useScheduleEvents } from "@/features/scheduled/queries";
import { ReferenceDialog } from "@/features/reference/ReferenceDialog";
import { ReportDialog } from "@/features/reports/ReportDialog";
import { useReportDialog } from "@/features/reports/store";
import { SearchDialog } from "@/features/search/SearchDialog";
import { SettingsDialog } from "@/features/settings/SettingsDialog";
import {
  isSettingsPath,
  settingsSubpath,
  useOpenSettings,
  type SettingsLocationState,
} from "@/features/settings/useOpenSettings";
import { ShortcutsDialog } from "@/features/shortcuts/ShortcutsDialog";
import { useDocumentLanguage, useT } from "@/i18n";
import { useUi } from "@/stores/ui";
import { PageRoutes } from "./PageRoutes";
import { Sidebar } from "./shell/Sidebar";
import { TitleBar } from "./shell/TitleBar";
import { useGlobalShortcuts } from "./useGlobalShortcuts";

/**
 * Root layout: title bar, sidebar, the current page and app-wide overlays.
 * The data router has a single splat route pointing here; pages are matched by `PageRoutes`
 * so the settings modal can keep the previous page visible behind it.
 */
export function AppLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const openReport = useReportDialog((s) => s.openReport);
  const t = useT();
  const sidebarOpen = useUi((s) => s.sidebarOpen);
  useGlobalShortcuts();
  useChatEvents();
  useMcpEvents();
  usePythonEvents();
  useSandboxEvents();
  useBrowserEvents();
  useChromeEvents();
  useScheduleEvents();
  useBenchmarkEvents();
  useUpdateEvents();
  useDesktopActions();
  useDocumentLanguage();
  // Utility Apps that name no model of their own use the one picked for new chats.
  const modelId = useUi((s) => s.modelId);
  useEffect(() => {
    void commands.setAppDefaultModel(modelId).catch(() => {});
  }, [modelId]);
  // The first screen is drawn: Oxide logs its start-up time (Settings → About shows it).
  useEffect(() => {
    void commands.appReady().catch(() => {});
  }, []);

  const settingsOpen = isSettingsPath(location.pathname);
  const settingsTarget = settingsOpen ? settingsSubpath(location.pathname) : undefined;
  const from = (location.state as SettingsLocationState | null)?.from ?? "/new";
  const pagePath = settingsOpen ? from : location.pathname;
  const activeChatId = matchPath("/chat/:id", pagePath)?.params.id;

  return (
    <div className="flex h-full flex-col bg-app text-fg">
      <TitleBar pagePath={pagePath} />
      <div className="flex min-h-0 flex-1">
        {sidebarOpen && <Sidebar activeChatId={activeChatId} />}
        <main className="relative flex min-w-0 flex-1 flex-col">
          <PageRoutes location={settingsOpen ? from : location} />
        </main>
      </div>

      <SettingsDialog
        open={settingsOpen}
        target={settingsTarget}
        navKey={location.key}
        onSelect={(id) => openSettings(id)}
        onClose={() => navigate(from, { replace: true })}
      />
      <SearchDialog />
      <ShortcutsDialog />
      <ReportDialog />
      <ReferenceDialog />
      <McpAskDialog />
      <Toaster
        reportLabel={t("report.reportThis")}
        onReport={(text) =>
          openReport("bug", {
            description: `I got this error in Oxide:\n\n> ${text}\n\nWhat I was doing: `,
          })
        }
      />
    </div>
  );
}
