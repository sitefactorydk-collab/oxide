import { Download, LoaderCircle, RefreshCw } from "lucide-react";
import type { UpdateStatus } from "@/bindings";
import { formatBytes } from "@/features/attachments/limits";
import { RowButton, SettingRow, SettingsGroup, Toggle } from "@/features/settings/ui";
import { DEFAULT_SETTINGS, useSettings, useUpdateSettings } from "@/features/settings/queries";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";
import { useCheckForUpdate, useInstallUpdate, useUpdateStatus } from "./queries";

/** Settings → About → Updates: check, install, and the automatic check switch (rows). */
export function UpdatesCard() {
  const { data: status } = useUpdateStatus();
  const check = useCheckForUpdate();
  const install = useInstallUpdate();
  const settings = useSettings().data ?? DEFAULT_SETTINGS;
  const update = useUpdateSettings();
  const fail = (e: unknown) => toast(errorMessage(e), "error");

  if (!status) return null;
  const busy =
    status.phase === "checking" ||
    status.phase === "downloading" ||
    status.phase === "installing" ||
    check.isPending ||
    install.isPending;

  return (
    <SettingsGroup title="Updates">
      <SettingRow
        label={
          <span role="status" className="flex items-center gap-2">
            {busy && <LoaderCircle className="size-4 animate-spin" />}
            {describe(status)}
          </span>
        }
        description={status.note ?? undefined}
        control={
          status.configured &&
          (status.phase === "available" && status.canInstall ? (
            <RowButton
              primary
              disabled={busy}
              onClick={() => install.mutate(undefined, { onError: fail })}
            >
              <Download />
              Install {status.available?.version} and restart
            </RowButton>
          ) : (
            <RowButton disabled={busy} onClick={() => check.mutate(undefined, { onError: fail })}>
              <RefreshCw />
              Check for updates
            </RowButton>
          ))
        }
      >
        {status.phase === "available" && status.available?.notes && (
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-sunken p-3 text-sm text-fg-muted">
            {status.available.notes}
          </pre>
        )}
        {status.error && status.phase === "failed" && (
          <p role="alert" className="text-sm text-danger">
            {status.error}
          </p>
        )}
      </SettingRow>
      {status.configured && (
        <Toggle
          label="Check for updates automatically"
          hint="Asks GitHub, where Oxide’s releases are, when Oxide starts."
          checked={settings.updates.checkAutomatically}
          onChange={(on) =>
            update((s) => ({ ...s, updates: { ...s.updates, checkAutomatically: on } }))
          }
        />
      )}
    </SettingsGroup>
  );
}

function describe(s: UpdateStatus): string {
  const current = `Version ${s.currentVersion}`;
  switch (s.phase) {
    case "idle":
      return s.configured ? `${current}. Not checked yet.` : current;
    case "checking":
      return "Checking for updates…";
    case "upToDate":
      return `${current} is the newest.`;
    case "available":
      return `Oxide ${s.available?.version ?? ""} is available (you have ${s.currentVersion}).`;
    case "downloading":
      return s.total
        ? `Downloading… ${formatBytes(s.downloaded)} of ${formatBytes(s.total)}`
        : `Downloading… ${formatBytes(s.downloaded)}`;
    case "installing":
      return "Installing. Oxide restarts in a moment…";
    case "failed":
      return "The last update check didn’t work.";
  }
}
