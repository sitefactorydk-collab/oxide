import { useQueryClient } from "@tanstack/react-query";
import { Bug, ExternalLink, Lightbulb, RefreshCw } from "lucide-react";
import type { SentReport } from "@/bindings";
import { Button } from "@/features/mcp/ui";
import { useT, type T } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { openExternal } from "@/lib/links";
import { formatRelative } from "@/lib/time";
import { reportKeys, useReportStatus, useSentReports } from "./queries";
import { useReportDialog } from "./store";

/** “Report a bug…” and “Request a feature…” buttons (Settings → About). */
export function ReportButtons() {
  const t = useT();
  const openReport = useReportDialog((s) => s.openReport);
  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => openReport("bug")}>
        <Bug /> {t("report.menu.bug")}
      </Button>
      <Button onClick={() => openReport("feature")}>
        <Lightbulb /> {t("report.menu.feature")}
      </Button>
    </div>
  );
}

/** The reports sent from this Oxide, with their state on GitHub (Settings → About). */
export function MyReports() {
  const t = useT();
  const qc = useQueryClient();
  const list = useSentReports();
  const reports = list.data ?? [];
  return (
    <section aria-label={t("report.mine")} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-base font-medium text-fg">{t("report.mine")}</h3>
        {reports.length > 0 && (
          <Button
            onClick={() => {
              void qc.invalidateQueries({ queryKey: reportKeys.all });
            }}
          >
            <RefreshCw /> {t("report.refresh")}
          </Button>
        )}
      </div>
      {list.error && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(list.error)}
        </p>
      )}
      {reports.length === 0 && !list.isLoading ? (
        <p className="text-sm text-fg-subtle">{t("report.mineEmpty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-xl border border-line bg-raised">
          {reports.map((r) => (
            <ReportRow key={r.number} t={t} report={r} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ReportRow({ t, report }: { t: T; report: SentReport }) {
  const status = useReportStatus(report.number);
  const Icon = report.kind === "bug" ? Bug : Lightbulb;
  const state = status.data?.state;
  return (
    <li
      aria-label={`#${report.number} ${report.title}`}
      className="flex items-center gap-3 px-3 py-2 text-md"
    >
      <Icon aria-hidden className="size-4 shrink-0 text-fg-subtle" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-fg">
          <span className="text-fg-subtle">#{report.number}</span> {report.title}
        </span>
        <span className="block text-xs text-fg-subtle">
          {status.data
            ? [
                t("report.comments", { n: status.data.comments }),
                status.data.updatedAt !== null &&
                  t("report.updated", { when: formatRelative(status.data.updatedAt) }),
              ]
                .filter(Boolean)
                .join(" · ")
            : status.error
              ? errorMessage(status.error)
              : `@${report.account} · ${formatRelative(report.createdAt)}`}
        </span>
      </span>
      {state && (
        <span
          data-testid={`report-state-${report.number}`}
          className={
            state === "open"
              ? "shrink-0 rounded bg-accent-soft px-1.5 py-0.5 text-xs text-fg"
              : "shrink-0 rounded bg-sunken px-1.5 py-0.5 text-xs text-fg-muted"
          }
        >
          {t(state === "open" ? "report.stateOpen" : "report.stateClosed")}
        </span>
      )}
      <Button
        label={`${t("report.open")} #${report.number}`}
        onClick={() => openExternal(report.url)}
      >
        <ExternalLink />
      </Button>
    </li>
  );
}
