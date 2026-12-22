import { useEffect, type ReactNode } from "react";
import { Link, Navigate } from "react-router";
import { PageHeader } from "@/components/PageHeader";
import { useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { useUi, type StudioTab } from "@/stores/ui";

/** `/studio`: the tab used last. */
export function StudioHome() {
  const tab = useUi((s) => s.studioTab);
  return <Navigate to={`/studio/${tab}`} replace />;
}

/** Creative Studio's page frame (Phase 50): the title, the tab's actions and the tabs. */
export function StudioShell({
  tab,
  action,
  children,
}: {
  tab: StudioTab;
  action?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const setTab = useUi((s) => s.setStudioTab);
  useEffect(() => setTab(tab), [setTab, tab]);
  const tabs: Array<[StudioTab, string]> = [
    ["apps", t("nav.apps")],
    ["games", t("studio.games")],
  ];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-page px-6 py-10">
        <PageHeader title={t("nav.studio")} action={action} />
        <nav aria-label={t("nav.studio")} className="mb-6 flex gap-5 border-b border-line">
          {tabs.map(([id, label]) => (
            <Link
              key={id}
              to={`/studio/${id}`}
              aria-current={id === tab ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 pb-2 text-md transition-colors",
                id === tab
                  ? "border-fg font-medium text-fg"
                  : "border-transparent text-fg-muted hover:text-fg",
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
        {children}
      </div>
    </div>
  );
}
