import { Archive, FolderOpen, LoaderCircle, Trash2 } from "lucide-react";
import { useState } from "react";
import type { DataExport } from "@/bindings";
import { formatBytes } from "@/features/attachments/limits";
import { DialogButtons, Modal, field } from "@/features/projects/ProjectDialogs";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { RowButton, SettingBlock, SettingRow, SettingsGroup } from "@/features/settings/ui";
import {
  openDataFolder,
  revealDataExport,
  useDataLocations,
  useDeleteAll,
  useExportAll,
} from "./queries";

/** The word the delete dialog asks for (the backend checks it too). */
const CONFIRM_WORD = "delete";

/** Settings → Data & privacy → Your data: where Oxide keeps things and "Export all". */
export function DataSection() {
  const { data: where } = useDataLocations();
  const exportAll = useExportAll();
  const [exported, setExported] = useState<DataExport | null>(null);
  const fail = (e: unknown) => toast(errorMessage(e), "error");

  return (
    <section aria-label="Data">
      <SettingsGroup title="Where your data is">
        <SettingBlock
          description="API keys, sign-ins and pairing tokens are kept in the system keychain, not in these folders."
          action={
            <RowButton onClick={() => void openDataFolder().catch(fail)}>
              <FolderOpen />
              Show folder
            </RowButton>
          }
        >
          {where ? (
            <dl className="grid grid-cols-[5rem_1fr] gap-x-4 gap-y-1 text-sm">
              <Row label="Data" value={where.data} />
              {where.config !== where.data && <Row label="Config" value={where.config} />}
              <Row label="Logs" value={where.logs} />
              {where.dataBytes !== null && (
                <Row label="Size" value={formatBytes(where.dataBytes)} testId="data-size" />
              )}
            </dl>
          ) : (
            <p className="text-sm text-fg-muted">Reading…</p>
          )}
        </SettingBlock>
      </SettingsGroup>

      <SettingsGroup title="Export">
        <SettingRow
          label="Export all"
          description="One zip with every chat, project, memory, artifact, scheduled task and setting."
          more="As JSON, with your attachments and skills, and the MCP config with its secrets removed. API keys are not included."
          control={
            <RowButton
              disabled={exportAll.isPending}
              onClick={() =>
                exportAll.mutate(undefined, {
                  onSuccess: (done) => {
                    if (done) setExported(done);
                  },
                  onError: fail,
                })
              }
            >
              {exportAll.isPending ? <LoaderCircle className="animate-spin" /> : <Archive />}
              {exportAll.isPending ? "Exporting…" : "Export all…"}
            </RowButton>
          }
        >
          {exported && (
            <div
              role="status"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-raised p-3 text-sm"
            >
              <span className="min-w-0 break-all text-fg">
                Saved {formatBytes(exported.bytes)}: {exported.tables} tables ({exported.rows} rows)
                and {exported.files} files.
              </span>
              <button
                type="button"
                onClick={() => void revealDataExport().catch(fail)}
                className="text-accent hover:underline"
              >
                Show in folder
              </button>
              {exported.skipped.length > 0 && (
                <p className="w-full text-fg-muted">Left out: {exported.skipped.join("; ")}</p>
              )}
            </div>
          )}
        </SettingRow>
      </SettingsGroup>
    </section>
  );
}

/** Data & privacy's Danger zone: delete everything (asks for a typed word first). */
export function DeleteAllData() {
  const [confirmOpen, setConfirmOpen] = useState(false);
  return (
    <>
      <SettingRow
        label="Delete all data"
        description="Removes everything Oxide keeps, then restarts it as if newly installed."
        more="Every chat, project, memory, artifact, skill, extension, scheduled task and setting, the managed Python and the sandboxes, and Oxide’s keychain entries. This can’t be undone, so export first if you may want anything back."
        control={
          <RowButton danger onClick={() => setConfirmOpen(true)}>
            <Trash2 />
            Delete all data…
          </RowButton>
        }
      />
      <DeleteAllDialog open={confirmOpen} onOpenChange={setConfirmOpen} />
    </>
  );
}

function DeleteAllDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  const del = useDeleteAll();
  const ready = typed.trim().toLowerCase() === CONFIRM_WORD;
  const close = (o: boolean) => {
    if (del.isPending || del.isSuccess) return;
    if (!o) setTyped("");
    onOpenChange(o);
  };
  return (
    <Modal open={open} onOpenChange={close} title="Delete all data?">
      {del.isSuccess ? (
        <p role="status" className="flex items-center gap-2 text-base text-fg">
          <LoaderCircle className="size-4 animate-spin" />
          Everything was deleted. Oxide is restarting…
          {del.data.leftovers.length > 0 && " A few files were in use; they go at the next start."}
        </p>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) del.mutate(typed);
          }}
        >
          <p className="text-base text-fg-muted">
            Every chat, project, setting, file and API key Oxide keeps is removed, and Oxide
            restarts. Type <strong className="text-fg">{CONFIRM_WORD}</strong> to confirm.
          </p>
          <input
            aria-label={`Type ${CONFIRM_WORD} to confirm`}
            data-autofocus=""
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className={cn(field, "h-9")}
            autoComplete="off"
            spellCheck={false}
          />
          {del.error && (
            <p role="alert" className="text-base text-danger">
              {errorMessage(del.error)}
            </p>
          )}
          <DialogButtons
            onCancel={() => close(false)}
            submitLabel={del.isPending ? "Deleting…" : "Delete everything"}
            disabled={!ready || del.isPending}
            danger
          />
        </form>
      )}
    </Modal>
  );
}

function Row({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="contents">
      <dt className="text-fg-subtle">{label}</dt>
      <dd data-testid={testId} className="min-w-0 break-all font-mono text-xs text-fg">
        {value}
      </dd>
    </div>
  );
}
