import { Blocks, Globe, Info, Play, ShieldAlert, Sparkles, Terminal } from "lucide-react";
import { useId, useState } from "react";
import type { BundleField, BundlePreview } from "@/bindings";
import { Button, FormRow, inputClass, textareaClass } from "@/features/mcp/ui";
import { Modal } from "@/features/projects/ProjectDialogs";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { initialValues, missingBundleFields } from "./form";
import { discardBundle, useInstallBundle } from "./queries";

/** What the dialog is for: a new plugin, a newer version, or the installed one's settings. */
export type BundleDialogMode = "install" | "update" | "settings";

const TITLE: Record<BundleDialogMode, (p: BundlePreview) => string> = {
  install: (p) => `Install ${p.displayName}?`,
  update: (p) => `Update ${p.displayName}?`,
  settings: (p) => `${p.displayName} settings`,
};

/**
 * A plugin bundle before anything is written: what it adds (skills, connectors with the
 * exact commands they run), what Oxide doesn't use, and its settings. Closing it drops the
 * download.
 */
export function BundleInstallDialog({
  preview,
  mode,
  onClose,
}: {
  preview: BundlePreview;
  mode: BundleDialogMode;
  onClose: () => void;
}) {
  const install = useInstallBundle();
  const [values, setValues] = useState(() => initialValues(preview.fields));
  const [problem, setProblem] = useState<string | null>(null);
  const local = preview.servers.filter((s) => s.local);
  const missing = missingBundleFields(preview.fields, values);

  const close = (installed: boolean) => {
    if (!installed) discardBundle(preview.stagingId);
    onClose();
  };
  const run = (start: boolean) => {
    if (missing[0]) {
      setProblem(`Fill in “${missing[0].title}” first.`);
      return;
    }
    setProblem(null);
    install.mutate(
      { stagingId: preview.stagingId, values, start },
      {
        onSuccess: (b) => {
          toast(
            mode === "settings"
              ? `Saved the settings of ${b.displayName}.`
              : mode === "update"
                ? `Updated ${b.displayName}${b.version ? ` to ${b.version}` : ""}.`
                : `Installed ${b.displayName}.`,
          );
          close(true);
        },
        onError: (e) => setProblem(errorMessage(e)),
      },
    );
  };
  const done = mode === "settings" ? "Save" : mode === "update" ? "Update" : "Install";

  return (
    <Modal
      open
      onOpenChange={(o) => !o && close(false)}
      title={TITLE[mode](preview)}
      description={preview.description || undefined}
      wide
    >
      <div className="-mx-1 min-h-0 flex-1 space-y-5 overflow-y-auto px-1">
        <p className="text-sm text-fg-subtle">
          {[
            preview.version &&
              (mode === "update" && preview.installedVersion
                ? `Version ${preview.installedVersion} → ${preview.version}`
                : `Version ${preview.version}`),
            preview.author && `by ${preview.author}`,
            preview.marketplace ? `from ${preview.marketplace}` : "from a file",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>

        {mode !== "settings" && (
          <section aria-label="What it adds">
            <h3 className="mb-2 text-sm font-medium text-fg-muted">What it adds</h3>
            <ul className="space-y-2">
              {preview.skills.map((s) => (
                <li key={`skill:${s}`} className="flex items-center gap-2.5 text-base text-fg">
                  <Sparkles aria-hidden className="size-4 shrink-0 text-accent" />
                  <span>
                    Skill <span className="font-medium">{s}</span>
                  </span>
                </li>
              ))}
              {preview.servers.map((s) => (
                <li key={`server:${s.name}`} className="rounded-lg border border-line px-3 py-2">
                  <p className="flex items-center gap-2.5 text-base text-fg">
                    {s.local ? (
                      <Terminal aria-hidden className="size-4 shrink-0 text-fg-muted" />
                    ) : (
                      <Globe aria-hidden className="size-4 shrink-0 text-fg-muted" />
                    )}
                    <span>
                      Connector <span className="font-medium">{s.name}</span>
                      {s.original !== s.name && (
                        <span className="text-fg-muted"> (“{s.original}” in the plugin)</span>
                      )}
                    </span>
                  </p>
                  <p className="mt-1.5 break-all rounded-md bg-sunken px-2 py-1 font-mono text-sm text-fg">
                    {s.command}
                  </p>
                  {s.env.length > 0 && (
                    <p className="mt-1 text-sm text-fg-subtle">Environment: {s.env.join(", ")}</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {preview.unused.length > 0 && (
          <section aria-label="Not used by Oxide" className="text-sm text-fg-muted">
            <h3 className="mb-1 flex items-center gap-1.5 font-medium">
              <Blocks aria-hidden className="size-4" />
              Not used by Oxide
            </h3>
            <p className="mb-1">
              The plugin also has parts made for Claude Code that Oxide has no equivalent for.
              They’re kept with the plugin’s files but don’t run:
            </p>
            <ul className="list-disc space-y-0.5 pl-5">
              {preview.unused.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
          </section>
        )}

        {preview.warnings.length > 0 && (
          <ul aria-label="Worth knowing" className="space-y-1 text-sm text-fg-muted">
            {preview.warnings.map((w) => (
              <li key={w} className="flex gap-2">
                <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                {w}
              </li>
            ))}
          </ul>
        )}

        {preview.fields.length > 0 && (
          <section aria-label="Settings" className="space-y-4">
            <h3 className="text-sm font-medium text-fg-muted">Settings</h3>
            {preview.fields.map((f, i) => (
              <BundleFieldInput
                key={f.key}
                field={f}
                autoFocus={i === 0}
                value={values[f.key] ?? ""}
                onChange={(v) => setValues((old) => ({ ...old, [f.key]: v }))}
              />
            ))}
          </section>
        )}

        {local.length > 0 && mode !== "settings" && (
          <p className="flex gap-2 rounded-lg bg-sunken px-3 py-2 text-sm text-fg">
            <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />
            Local connectors run these commands on your computer with your permissions. Install
            plugins only from people you trust.
          </p>
        )}
        {problem && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-base text-fg">
            {problem}
          </p>
        )}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        <Button onClick={() => close(false)}>Cancel</Button>
        {local.length > 0 ? (
          <>
            <Button disabled={install.isPending} onClick={() => run(false)}>
              {done} without starting
            </Button>
            <Button primary disabled={install.isPending} onClick={() => run(true)}>
              <Play />
              {install.isPending ? "Working…" : `${done} and start`}
            </Button>
          </>
        ) : (
          <Button primary disabled={install.isPending} onClick={() => run(true)}>
            {install.isPending ? "Working…" : done}
          </Button>
        )}
      </div>
    </Modal>
  );
}

function BundleFieldInput({
  field,
  value,
  autoFocus,
  onChange,
}: {
  field: BundleField;
  value: string;
  autoFocus?: boolean;
  onChange: (v: string) => void;
}) {
  const id = useId();
  const label = `${field.title}${field.required ? " *" : ""}`;
  const hint = (
    <>
      {field.description && <span>{field.description} </span>}
      {field.sensitive && <span className="text-fg-subtle">Kept in your system’s keychain.</span>}
      {field.multiple && <span className="text-fg-subtle">One per line.</span>}
    </>
  );
  const focus = autoFocus ? { "data-autofocus": true } : {};
  if (field.kind === "boolean") {
    return (
      <div>
        <label className="flex items-center gap-2 text-base text-fg">
          <input
            type="checkbox"
            checked={value === "true"}
            onChange={(e) => onChange(e.target.checked ? "true" : "false")}
          />
          {field.title}
        </label>
        {field.description && <p className="mt-1 text-sm text-fg-muted">{field.description}</p>}
      </div>
    );
  }
  return (
    <FormRow label={label} htmlFor={id} hint={hint}>
      {field.options.length > 0 ? (
        <select
          id={id}
          {...focus}
          className={inputClass}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {!field.default && <option value="">(not set)</option>}
          {field.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : field.multiple ? (
        <textarea
          id={id}
          {...focus}
          rows={3}
          className={textareaClass}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          id={id}
          {...focus}
          type={field.sensitive ? "password" : field.kind === "number" ? "number" : "text"}
          min={field.min ?? undefined}
          max={field.max ?? undefined}
          autoComplete="off"
          spellCheck={false}
          className={cn(inputClass, field.sensitive && "font-mono")}
          value={value}
          placeholder={
            field.sensitive && field.saved
              ? "Saved — leave empty to keep it"
              : field.kind === "directory"
                ? "A folder’s full path"
                : field.kind === "file"
                  ? "A file’s full path"
                  : field.default
                    ? `Default: ${field.default}`
                    : undefined
          }
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </FormRow>
  );
}
