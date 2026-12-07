import { useEffect, useState } from "react";
import { NumberSetting } from "@/components/NumberSetting";
import { Toggle } from "@/features/models/ModelsSection";
import {
  DEFAULT_SETTINGS,
  useSetPythonSettings,
  useSetShellSettings,
  useSetToolSettings,
  useSettings,
} from "@/features/settings/queries";
import { platform } from "@/lib/platform";
import { allModels, isUsable } from "@/features/models/models";
import { useModels } from "@/features/models/queries";
import { MODE_HINTS, MODE_LABELS } from "@/features/permissions/labels";
import type { PermissionMode } from "@/bindings";

const MAX_STEPS = 200;

/** Settings → Permissions: approvals and the tool loop. */
export function PermissionsSection() {
  const { data } = useSettings();
  const tools = (data ?? DEFAULT_SETTINGS).tools;
  const set = useSetToolSettings();
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <p className="text-base text-fg-muted">
        Oxide asks before a connector’s tool runs. Each request shows the tool, its server and its
        arguments, with <em>Allow once</em>, <em>Allow always for this chat</em> and <em>Deny</em>.
      </p>
      <Toggle
        label="Run read-only connector tools without asking"
        hint="Tools whose server marks them as read-only (readOnlyHint). The hint comes from the server, so only turn this on for servers you trust."
        checked={tools.autoAllowReadOnly}
        onChange={(autoAllowReadOnly) => set({ autoAllowReadOnly })}
      />
      <Toggle
        label="Ask before web search and web fetch"
        hint="Oxide’s own web tools only read public pages, so they run without asking unless this is on."
        checked={tools.askBeforeWeb}
        onChange={(askBeforeWeb) => set({ askBeforeWeb })}
      />
      <StepsField value={tools.maxSteps} onChange={(maxSteps) => set({ maxSteps })} />
      <AutoModeSection />
      <p className="text-base text-fg-muted">
        In folders you share with a chat, Oxide lists, reads and searches files without asking, and
        asks before it writes, edits, moves or deletes anything. Deleted files go to a{" "}
        <code>_to_delete</code> folder unless the chat’s panel allows deleting for good.
      </p>
      <ShellSection />
      <PythonToolSection />
    </div>
  );
}

/** Permission modes (Phase 23): the default for new chats, the safety check, always ask. */
function AutoModeSection() {
  const { data } = useSettings();
  const tools = (data ?? DEFAULT_SETTINGS).tools;
  const set = useSetToolSettings();
  const { data: lists } = useModels();
  const usable = allModels(lists ?? []).filter(isUsable);
  const joined = tools.alwaysAsk.join("\n");
  const [draft, setDraft] = useState(joined);
  useEffect(() => setDraft(joined), [joined]);
  const save = () => {
    const alwaysAsk = [
      ...new Set(
        draft
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean),
      ),
    ];
    if (alwaysAsk.join("\n") !== joined) set({ alwaysAsk });
  };
  const providerName = (providerId: string) =>
    lists?.find((l) => l.providerId === providerId)?.providerName ?? providerId;
  return (
    <section
      aria-label="Permission modes"
      className="flex flex-col gap-4 border-t border-line pt-5"
    >
      <h3 className="text-md font-semibold text-fg">Permission modes</h3>
      <p className="text-sm text-fg-subtle">
        Each chat runs in <em>Manual</em> or <em>Auto</em>, picked beside the model in the composer.
        In Auto, reads, changes inside shared folders and tools you allowed for the chat run on
        their own; deleting for good, computer use, media generation and saving skills always ask;
        everything else goes to the safety check, which stops to ask when an action looks risky. The
        check sees your messages and the tool calls, never the model’s own text or what tools
        returned.
      </p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-md font-medium text-fg">New chats start in</legend>
        {(["manual", "auto"] as PermissionMode[]).map((m) => (
          <label key={m} className="flex cursor-pointer items-start gap-2.5">
            <input
              type="radio"
              name="default-mode"
              checked={tools.defaultMode === m}
              onChange={() => set({ defaultMode: m })}
              className="mt-1 accent-[var(--ox-accent)]"
            />
            <span>
              <span className="text-md text-fg">{MODE_LABELS[m]}</span>
              <span className="block text-sm text-fg-subtle">{MODE_HINTS[m]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-2">
        <span className="text-md font-medium text-fg">Safety check model</span>
        <span className="text-sm text-fg-subtle">
          The model that judges risky actions in Auto. A local model (LM Studio, Strata) keeps the
          cost down; it is asked once per checked action, twice when it flags one.
        </span>
        <select
          aria-label="Safety check model"
          value={tools.safetyModel ?? ""}
          onChange={(e) => set({ safetyModel: e.target.value || null })}
          className="h-10 w-96 max-w-full rounded-lg border border-line bg-raised px-3 text-md text-fg outline-none focus:border-accent"
        >
          <option value="">The chat’s own model</option>
          {usable.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label} ({providerName(m.providerId)})
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-md font-medium text-fg">Always ask</span>
        <span className="text-sm text-fg-subtle">
          Tools that ask even in Auto, one per line: a tool’s name (<code>run_command</code>), a
          connector’s tool as <code>server/tool</code>, or a whole connector by its name.
        </span>
        <textarea
          aria-label="Tools that always ask"
          value={draft}
          rows={3}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          placeholder={"github/create_pull_request\nslack"}
          className="rounded-lg border border-line bg-raised px-3 py-2 font-mono text-sm text-fg outline-none focus:border-line-strong"
        />
      </label>
    </section>
  );
}

/** The shell tool: off by default; commands ask unless they're on the allowlist. */
function ShellSection() {
  const { data } = useSettings();
  const shell = (data ?? DEFAULT_SETTINGS).shell;
  const set = useSetShellSettings();
  const joined = shell.allowlist.join("\n");
  const [draft, setDraft] = useState(joined);
  useEffect(() => setDraft(joined), [joined]);
  const save = () => {
    const allowlist = [
      ...new Set(
        draft
          .split("\n")
          .map((l) => l.trim().replace(/\s+/g, " "))
          .filter(Boolean),
      ),
    ];
    if (allowlist.join("\n") !== joined) set({ allowlist });
  };
  return (
    <section aria-label="Shell commands" className="flex flex-col gap-4 border-t border-line pt-5">
      <h3 className="text-md font-semibold text-fg">Shell commands</h3>
      <Toggle
        label="Let models run commands in shared folders"
        hint={`Commands run in ${platform === "windows" ? "PowerShell" : "the system shell"} on this computer, inside a folder shared with the chat. Each command asks first unless it's on the allowlist below.`}
        checked={shell.enabled}
        onChange={(enabled) => set({ enabled })}
      />
      {shell.enabled && (
        <>
          <NumberSetting
            label="Time limit per command (seconds)"
            hint="A command still running after this is stopped, with whatever it started. 1–3600."
            value={shell.timeoutSecs}
            min={1}
            max={3600}
            onChange={(timeoutSecs) => set({ timeoutSecs })}
          />
          <label className="flex flex-col gap-1.5">
            <span className="text-md font-medium text-fg">Run without asking</span>
            <span className="text-sm text-fg-subtle">
              One command per line. A command runs without asking when it starts with a line here,
              word by word (<code>git status</code> allows <code>git status -s</code>, not{" "}
              <code>git push</code>). Commands that chain or redirect (<code>;</code>,{" "}
              <code>&amp;&amp;</code>, <code>|</code>, <code>&gt;</code>) always ask.
            </span>
            <textarea
              aria-label="Commands that run without asking"
              value={draft}
              rows={4}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={save}
              placeholder={platform === "windows" ? "Get-ChildItem\ngit status" : "ls\ngit status"}
              className="rounded-lg border border-line bg-raised px-3 py-2 font-mono text-sm text-fg outline-none focus:border-line-strong"
            />
          </label>
        </>
      )}
    </section>
  );
}

/** The Python tool: on by default, but every run asks first. */
function PythonToolSection() {
  const { data } = useSettings();
  const python = (data ?? DEFAULT_SETTINGS).python;
  const set = useSetPythonSettings();
  return (
    <section aria-label="Python" className="flex flex-col gap-4 border-t border-line pt-5">
      <h3 className="text-md font-semibold text-fg">Python</h3>
      <Toggle
        label="Let models run Python code"
        hint="Code runs on this computer as you, in Oxide’s own Python with pandas, numpy, matplotlib and openpyxl, in a folder for the chat (or a folder you share with it). It is not sandboxed, so each run asks first; Allow always applies to the current chat only. Set up and repair Python in Settings → Developer → Managed Python."
        checked={python.enabled}
        onChange={(enabled) => set({ enabled })}
      />
      {python.enabled && (
        <NumberSetting
          label="Time limit per script (seconds)"
          hint="A script still running after this is stopped. 1–3600."
          value={python.timeoutSecs}
          min={1}
          max={3600}
          onChange={(timeoutSecs) => set({ timeoutSecs })}
        />
      )}
    </section>
  );
}

function StepsField({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <NumberSetting
      label="Most tool steps per reply"
      hint={`A step is one round of the model calling tools and getting their results. When a reply reaches the limit, Oxide stops it and says so. 1–${MAX_STEPS}.`}
      value={value}
      min={1}
      max={MAX_STEPS}
      onChange={onChange}
    />
  );
}
