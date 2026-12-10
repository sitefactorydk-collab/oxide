import { useEffect, useState } from "react";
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
import { textareaClass } from "@/features/mcp/ui";
import { LevelGrantList } from "./GrantList";
import {
  More,
  NumberSetting,
  RadioRows,
  Select,
  SettingBlock,
  SettingRow,
  SettingsGroup,
  SettingsIntro,
  Toggle,
} from "@/features/settings/ui";

const MAX_STEPS = 5000;

/** Settings → Permissions: approvals and the tool loop. */
export function PermissionsSection() {
  const { data } = useSettings();
  const tools = (data ?? DEFAULT_SETTINGS).tools;
  const set = useSetToolSettings();
  return (
    <>
      <SettingsIntro>
        Oxide asks before a connector’s tool runs. Each request shows the tool, its server and its
        arguments, with <em>Allow once</em>, <em>Allow always for this chat</em> and <em>Deny</em>.
      </SettingsIntro>
      <SettingsGroup title="Approvals">
        <Toggle
          label="Run read-only connector tools without asking"
          hint="Tools whose server marks them as read-only (readOnlyHint)."
          more="The hint comes from the server, so only turn this on for servers you trust."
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
      </SettingsGroup>
      <AutoModeSection />
      <SettingsGroup
        title="Allowed everywhere"
        description="Tools and connectors set for every chat with the gear in a chat’s Tool Checks. A chat’s or project’s own setting beats these."
      >
        <SettingBlock>
          <LevelGrantList
            level="everywhere"
            id={null}
            label="Allowed everywhere"
            empty="Nothing yet. In a chat, open the details panel and use a tool’s gear in Tool Checks."
          />
        </SettingBlock>
      </SettingsGroup>
      <SettingsGroup title="Shared folders">
        <SettingBlock>
          <p className="text-sm text-fg-muted">
            In folders you share with a chat, Oxide lists, reads and searches files without asking,
            and asks before it writes, edits, moves or deletes anything. Deleted files go to a{" "}
            <code>_to_delete</code> folder unless the chat’s panel allows deleting for good.
          </p>
        </SettingBlock>
      </SettingsGroup>
      <ShellSection />
      <PythonToolSection />
    </>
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
    <SettingsGroup
      title="Permission modes"
      description={
        <>
          Each chat runs in <em>Manual</em> or <em>Auto</em>, picked beside the model in the
          composer.
          <More>
            In Auto, reads, changes inside shared folders and tools you allowed for the chat run on
            their own; deleting for good, computer use, media generation and saving skills always
            ask; everything else goes to the safety check, which stops to ask when an action looks
            risky. The check sees your messages and the tool calls, never the model’s own text or
            what tools returned.
          </More>
        </>
      }
    >
      <SettingBlock label="New chats start in">
        <RadioRows<PermissionMode>
          label="New chats start in"
          value={tools.defaultMode}
          onChange={(defaultMode) => set({ defaultMode })}
          options={(["manual", "auto"] as PermissionMode[]).map((m) => ({
            id: m,
            label: MODE_LABELS[m],
            hint: MODE_HINTS[m],
          }))}
        />
      </SettingBlock>
      <SettingRow
        label="Safety check model"
        description="The model that judges risky actions in Auto."
        more="A local model (LM Studio, Strata) keeps the cost down; it is asked once per checked action, twice when it flags one."
        control={
          <Select
            aria-label="Safety check model"
            value={tools.safetyModel ?? ""}
            onChange={(e) => set({ safetyModel: e.target.value || null })}
          >
            <option value="">The chat’s own model</option>
            {usable.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} ({providerName(m.providerId)})
              </option>
            ))}
          </Select>
        }
      />
      <SettingBlock
        label="Always ask"
        description={
          <>
            Tools that ask even in Auto, one per line: a tool’s name (<code>run_command</code>), a
            connector’s tool as <code>server/tool</code>, or a whole connector by its name.
          </>
        }
      >
        <textarea
          aria-label="Tools that always ask"
          value={draft}
          rows={3}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          placeholder={"github/create_pull_request\nslack"}
          className={textareaClass}
        />
      </SettingBlock>
    </SettingsGroup>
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
    <SettingsGroup title="Shell commands">
      <Toggle
        label="Let models run commands in shared folders"
        hint={`Commands run in ${platform === "windows" ? "PowerShell" : "the system shell"} on this computer, inside a folder shared with the chat.`}
        more="Each command asks first unless it's on the allowlist below."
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
          <SettingBlock
            label="Run without asking"
            description={
              <>
                One command per line. A command runs without asking when it starts with a line here,
                word by word (<code>git status</code> allows <code>git status -s</code>, not{" "}
                <code>git push</code>). Commands that chain or redirect (<code>;</code>,{" "}
                <code>&amp;&amp;</code>, <code>|</code>, <code>&gt;</code>) always ask.
              </>
            }
          >
            <textarea
              aria-label="Commands that run without asking"
              value={draft}
              rows={4}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={save}
              placeholder={platform === "windows" ? "Get-ChildItem\ngit status" : "ls\ngit status"}
              className={textareaClass}
            />
          </SettingBlock>
        </>
      )}
    </SettingsGroup>
  );
}

/** The Python tool: on by default, but every run asks first. */
function PythonToolSection() {
  const { data } = useSettings();
  const python = (data ?? DEFAULT_SETTINGS).python;
  const set = useSetPythonSettings();
  return (
    <SettingsGroup title="Python">
      <Toggle
        label="Let models run Python code"
        hint="Code runs on this computer as you, in Oxide’s own Python; it isn’t sandboxed, so each run asks first."
        more="It has pandas, numpy, matplotlib and openpyxl, and runs in a folder for the chat (or a folder you share with it). Allow always applies to the current chat only. Set up and repair Python in Settings → Developer → Managed Python."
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
    </SettingsGroup>
  );
}

function StepsField({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <NumberSetting
      label="Most tool steps per reply"
      hint={`A step is one round of the model calling tools and getting their results. 1–${MAX_STEPS}.`}
      more="When a reply reaches the limit, Oxide stops it and says so."
      value={value}
      min={1}
      max={MAX_STEPS}
      onChange={onChange}
    />
  );
}
