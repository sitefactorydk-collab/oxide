import { ArrowLeft, Globe, KeyRound, Play, ShieldAlert, Terminal } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type {
  CatalogueItem,
  RegistryAdd,
  RegistryConnector,
  RegistryField,
  RegistryPlan,
} from "@/bindings";
import { useMcpServers } from "@/features/mcp/queries";
import { Button, FormRow, inputClass } from "@/features/mcp/ui";
import { Modal } from "@/features/projects/ProjectDialogs";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import {
  connectorName,
  defaultOption,
  displayName,
  KIND_LABEL,
  missingFields,
  runtimeNote,
  TARGET_LABEL,
} from "./form";
import { useAddConnector, usePlanConnector } from "./queries";

/**
 * Adds a connector from the catalogue, or changes or updates one added from it: pick how to
 * run it, fill in what it asks for, then see exactly what Oxide will run or connect to.
 */
export function RegistryAddDialog({
  item,
  edit,
  onClose,
}: {
  item: CatalogueItem;
  /** Changing (or updating) a connector added earlier. */
  edit?: RegistryConnector;
  /** `done`: the connector was saved. */
  onClose: (done?: boolean) => void;
}) {
  const server = item.server;
  const { data: servers } = useMcpServers();
  const taken = useMemo(
    () => servers.map((s) => s.name).filter((n) => n !== edit?.server),
    [servers, edit?.server],
  );
  const supported = server.options.filter((o) => o.kind !== "unsupported");
  const unsupported = server.options.filter((o) => o.kind === "unsupported");
  const [optionId, setOptionId] = useState(
    () =>
      (edit && supported.some((o) => o.id === edit.reference.option)
        ? edit.reference.option
        : defaultOption(server.options)?.id) ?? "",
  );
  const option = supported.find((o) => o.id === optionId);
  const [name, setName] = useState(() => edit?.server ?? connectorName(server, taken));
  const [values, setValues] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {};
    for (const [k, val] of Object.entries(edit?.reference.values ?? {})) {
      if (val !== undefined) v[k] = val;
    }
    return v;
  });
  const [plan, setPlan] = useState<RegistryPlan | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const planning = usePlanConnector();
  const adding = useAddConnector();
  const saved = edit?.savedSecrets ?? [];
  const updating = edit !== undefined && edit.reference.version !== server.version;
  const title = edit
    ? updating
      ? `Update ${edit.server} to ${server.version}`
      : `Change ${edit.server}`
    : `Add ${displayName(server)}`;

  const request = (start: boolean): RegistryAdd => ({
    registryName: server.name,
    version: server.version,
    option: optionId,
    name: name.trim(),
    values,
    replace: edit?.server ?? null,
    start,
  });

  const review = () => {
    if (!option) return;
    setProblem(null);
    if (!name.trim()) return setProblem("Give the connector a name.");
    if (taken.includes(name.trim()))
      return setProblem(`There’s already a connector called “${name.trim()}”.`);
    const missing = missingFields(option.fields, values, saved);
    if (missing[0]) return setProblem(`Fill in “${missing[0].label}”.`);
    planning.mutate(request(true), {
      onSuccess: (p) => {
        if (p.missing[0]) setProblem(`Fill in “${p.missing[0]}”.`);
        else setPlan(p);
      },
      onError: (e) => setProblem(errorMessage(e)),
    });
  };

  const add = (start: boolean) =>
    adding.mutate(request(start), {
      onSuccess: () => {
        toast(
          edit
            ? `Updated ${name.trim()}.`
            : start || plan?.needsConsent === false
              ? `Added ${name.trim()}.`
              : `Added ${name.trim()}. It starts when you trust it on this page.`,
        );
        onClose(true);
      },
      onError: (e) => setProblem(errorMessage(e)),
    });

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={plan ? (plan.needsConsent ? "Run this command?" : "Connect to this server?") : title}
      description={plan ? undefined : (item.suggested?.why ?? (server.description || undefined))}
      wide
    >
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {plan ? (
          <PlanView plan={plan} server={server.name} />
        ) : (
          <div className="space-y-4">
            {supported.length > 1 && (
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-fg-muted">How to run it</legend>
                <div className="space-y-1.5">
                  {supported.map((o) => (
                    <label
                      key={o.id}
                      className={cn(
                        "flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-base",
                        o.id === optionId ? "border-accent bg-accent-soft" : "border-line",
                      )}
                    >
                      <input
                        type="radio"
                        name="registry-option"
                        checked={o.id === optionId}
                        onChange={() => setOptionId(o.id)}
                      />
                      <span className="font-medium text-fg">{KIND_LABEL[o.kind]}</span>
                      <span className="truncate text-fg-muted">
                        {o.label.split(" · ").slice(1).join(" · ")}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {option && supported.length === 1 && (
              <p className="text-base text-fg-muted">
                <span className="font-medium text-fg">{KIND_LABEL[option.kind]}</span> ·{" "}
                {option.label.split(" · ").slice(1).join(" · ")}
              </p>
            )}
            {option && runtimeNote(option.kind) && (
              <p className="text-sm text-fg-subtle">{runtimeNote(option.kind)}</p>
            )}
            {!option && (
              <p className="rounded-lg bg-sunken px-3 py-2 text-base text-fg">
                Oxide can’t run this server from the catalogue.
              </p>
            )}
            {option && (
              <FormRow label="Name in Oxide" htmlFor="registry-name">
                <input
                  id="registry-name"
                  data-autofocus
                  className={inputClass}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </FormRow>
            )}
            {option?.fields.map((f) => (
              <FieldInput
                key={`${option.id}:${f.key}`}
                field={f}
                value={values[f.key] ?? ""}
                saved={saved.includes(f.key)}
                onChange={(v) => setValues((old) => ({ ...old, [f.key]: v }))}
              />
            ))}
            {unsupported.length > 0 && (
              <details className="text-sm text-fg-muted">
                <summary className="cursor-pointer">Other ways it’s offered</summary>
                <ul className="mt-1.5 space-y-1">
                  {unsupported.map((o) => (
                    <li key={o.id}>
                      <span className="text-fg">{o.label}</span>: {o.whyNot}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p className="text-sm text-fg-subtle">
              From the MCP Registry: <span className="font-mono">{server.name}</span>{" "}
              {server.version}
              {server.repositoryUrl && (
                <>
                  {" · "}
                  <span className="font-mono">{server.repositoryUrl}</span>
                </>
              )}
            </p>
          </div>
        )}
        {problem && (
          <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-base text-fg">
            {problem}
          </p>
        )}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {plan ? (
          <>
            <Button onClick={() => setPlan(null)} className="mr-auto">
              <ArrowLeft />
              Back
            </Button>
            {plan.needsConsent ? (
              <>
                <Button disabled={adding.isPending} onClick={() => add(false)}>
                  Add without starting
                </Button>
                <Button primary disabled={adding.isPending} onClick={() => add(true)}>
                  <Play />
                  {edit ? "Save and start" : "Add and start"}
                </Button>
              </>
            ) : (
              <Button primary disabled={adding.isPending} onClick={() => add(true)}>
                {edit ? "Save" : "Add connector"}
              </Button>
            )}
          </>
        ) : (
          <>
            <Button onClick={() => onClose()}>Cancel</Button>
            <Button primary disabled={!option || planning.isPending} onClick={review}>
              {planning.isPending ? "Checking…" : "Continue"}
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}

function FieldInput({
  field,
  value,
  saved,
  onChange,
}: {
  field: RegistryField;
  value: string;
  saved: boolean;
  onChange: (v: string) => void;
}) {
  const id = useId();
  const label = `${field.label}${field.required ? " *" : ""}`;
  const hint = (
    <>
      {field.description && <span>{field.description} </span>}
      <span className="text-fg-subtle">
        {TARGET_LABEL[field.target]}
        {field.secret && " · kept in your system’s keychain"}
      </span>
    </>
  );
  if (field.format === "boolean") {
    return (
      <div>
        <label className="flex items-center gap-2 text-base text-fg">
          <input
            type="checkbox"
            checked={value === "true" || (value === "" && field.default === "true")}
            onChange={(e) => onChange(e.target.checked ? "true" : "false")}
          />
          {field.label}
        </label>
        <p className="mt-1 text-sm text-fg-muted">{hint}</p>
      </div>
    );
  }
  return (
    <FormRow label={label} htmlFor={id} hint={hint}>
      {field.choices.length > 0 ? (
        <select
          id={id}
          className={inputClass}
          value={value || field.default || ""}
          onChange={(e) => onChange(e.target.value)}
        >
          {!field.required && !field.default && <option value="">(not set)</option>}
          {field.choices.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type={field.secret ? "password" : "text"}
          autoComplete="off"
          spellCheck={false}
          className={cn(inputClass, field.secret && "font-mono")}
          value={value}
          placeholder={
            saved
              ? "Saved — leave empty to keep it"
              : field.default
                ? `Default: ${field.default}`
                : field.format === "filepath"
                  ? "A folder or file path"
                  : undefined
          }
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </FormRow>
  );
}

/** The consent step: exactly what will run (or be connected to), secrets hidden. */
function PlanView({ plan, server }: { plan: RegistryPlan; server: string }) {
  return (
    <div className="space-y-4 text-base">
      {plan.needsConsent ? (
        <>
          <p className="flex gap-2 rounded-lg bg-sunken px-3 py-2.5 text-fg">
            <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />
            <span>
              Oxide will run this program on your computer with your permissions, every time the
              connector starts. Anyone can publish to the MCP Registry; add it only if you trust{" "}
              <span className="font-mono">{server}</span>.
            </span>
          </p>
          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-fg-muted">
              <Terminal aria-hidden className="size-4" />
              Command
            </p>
            <pre
              data-testid="registry-command"
              className="whitespace-pre-wrap break-all rounded-lg border border-line bg-raised px-3 py-2 font-mono text-sm text-fg"
            >
              {plan.commandLine}
            </pre>
          </div>
          {plan.env.length > 0 && (
            <p className="text-fg-muted">
              Environment variables:{" "}
              <span className="font-mono text-fg">{plan.env.join(", ")}</span>
            </p>
          )}
        </>
      ) : (
        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-fg-muted">
            <Globe aria-hidden className="size-4" />
            Address
          </p>
          <pre className="whitespace-pre-wrap break-all rounded-lg border border-line bg-raised px-3 py-2 font-mono text-sm text-fg">
            {plan.url}
          </pre>
          {plan.headers.length > 0 && (
            <p className="mt-2 text-fg-muted">
              Headers sent: <span className="font-mono text-fg">{plan.headers.join(", ")}</span>
            </p>
          )}
          <p className="mt-2 text-fg-muted">
            If the server asks you to sign in, Oxide opens your browser for it; the connector then
            shows <span className="text-fg">Sign in</span> on the Plugins page.
          </p>
        </div>
      )}
      {plan.secrets.length > 0 && (
        <p className="flex items-center gap-1.5 text-fg-muted">
          <KeyRound aria-hidden className="size-4" />
          Kept in your system’s keychain, not in oxide_config.json: {plan.secrets.join(", ")}
        </p>
      )}
    </div>
  );
}
