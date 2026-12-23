import { useEffect, useState } from "react";
import {
  DEFAULT_SETTINGS,
  useSetCapabilityDefaults,
  useSetPythonSettings,
  useSetShellSettings,
  useSetToolSettings,
  useSettings,
} from "@/features/settings/queries";
import { platform } from "@/lib/platform";
import { allModels, isUsable } from "@/features/models/models";
import { useModels } from "@/features/models/queries";
import { MODE_HINTS, MODE_LABELS } from "@/features/permissions/labels";
import type { CapabilityLevel, PermissionMode } from "@/bindings";
import {
  CAPABILITIES,
  CAPABILITY_HINTS,
  CAPABILITY_LABELS,
  LEVEL_HINTS,
  LEVEL_LABELS,
  levelsFor,
  runsCode,
} from "@/features/permissions/capabilities";
import { textareaClass } from "@/features/mcp/ui";
import {
  NumberSetting,
  RadioRows,
  Select,
  SettingBlock,
  SettingRow,
  SettingsGroup,
  SettingsIntro,
  Segmented,
} from "@/features/settings/ui";

const MAX_STEPS = 5000;

/**
 * Settings → Permissions (Phase 49): the defaults for new chats — how much Oxide asks and what
 * the AI may use — and, folded away, the safety check, Always ask, the command allowlist and
 * the limits. A project (its page) or a chat (the composer's permissions menu) can change the
 * defaults for itself.
 */
export function PermissionsSection() {
  const { data } = useSettings();
  const settings = data ?? DEFAULT_SETTINGS;
  const setTools = useSetToolSettings();
  const setCaps = useSetCapabilityDefaults();
  const [advanced, setAdvanced] = useState(false);
  return (
    <>
      <SettingsIntro>
        Each chat answers two questions: <em>how much Oxide asks</em> (Auto or Manual) and{" "}
        <em>what the AI may use</em>. These are the defaults for new chats; a project’s page and a
        chat’s permissions menu (beside the model) can change them for themselves. Something that is
        off isn’t offered to the AI at all; it can ask you to turn it on.
      </SettingsIntro>
      <SettingsGroup title="How much Oxide asks">
        <SettingBlock label="New chats start in">
          <RadioRows<PermissionMode>
            label="New chats start in"
            value={settings.tools.defaultMode}
            onChange={(defaultMode) => setTools({ defaultMode })}
            options={(["auto", "manual"] as PermissionMode[]).map((m) => ({
              id: m,
              label: MODE_LABELS[m],
              hint: MODE_HINTS[m],
            }))}
          />
        </SettingBlock>
      </SettingsGroup>
      <SettingsGroup
        title="What the AI may use"
        description="Shell commands and Python can be Full for a project or a chat, never for every chat."
      >
        {CAPABILITIES.map((c) => (
          <SettingRow
            key={c}
            label={CAPABILITY_LABELS[c]}
            description={CAPABILITY_HINTS[c]}
            more={runsCode(c) ? LEVEL_HINTS.limited : undefined}
            control={
              <Segmented<CapabilityLevel>
                label={`${CAPABILITY_LABELS[c]} for new chats`}
                value={settings.capabilities[c]}
                onChange={(level) => setCaps({ [c]: level })}
                options={levelsFor(c, "defaults").map((l) => ({ id: l, label: LEVEL_LABELS[l] }))}
              />
            }
          />
        ))}
      </SettingsGroup>
      <SettingsGroup title="Shared folders">
        <SettingBlock>
          <p className="text-sm text-fg-muted">
            In folders you share with a chat, Oxide lists, reads and searches files without asking.
            In Manual it asks before it writes, edits, moves or deletes anything; in Auto changes
            there run on their own. Deleted files go to a <code>_to_delete</code> folder unless the
            chat’s panel allows deleting for good.
          </p>
        </SettingBlock>
      </SettingsGroup>
      <SettingsGroup
        title="Advanced"
        action={
          <button
            type="button"
            aria-expanded={advanced}
            onClick={() => setAdvanced((a) => !a)}
            className="text-sm text-fg-muted hover:text-fg"
          >
            {advanced ? "Hide" : "Show"}
          </button>
        }
        description="The safety check, tools that always ask, commands that run without asking, and limits."
      >
        {advanced ? (
          <>
            <AutoModeSection />
            <ShellSection />
            <PythonToolSection />
            <StepsField
              value={settings.tools.maxSteps}
              onChange={(maxSteps) => setTools({ maxSteps })}
            />
          </>
        ) : null}
      </SettingsGroup>
    </>
  );
}

/** The safety check and the Always ask list (Advanced). */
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
    <>
      <SettingRow
        label="Safety check model"
        description="The model that judges risky commands and scripts in Auto."
        more="In Auto, deleting for good, computer use, media generation and saving skills always ask. Shell commands, Python and scripts for a connector (not Blender’s) go to the safety check when they could do harm, and it stops to ask when one looks risky. Everything else runs on its own, also connectors that send or change things and Chrome on websites: put a tool under Always ask, or set it to Ask in a chat, to decide yourself. It sees your messages and the tool calls, never the model’s own text or what tools returned. A local model (LM Studio, Strata) keeps the cost down."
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
            Tools that ask every time, in Auto and Manual and on Full, one per line: a tool’s name (
            <code>web_fetch</code>), a connector’s tool as <code>server/tool</code>, or a whole
            connector by its name.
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
    </>
  );
}

/** Shell commands (Advanced): the time limit and the allowlist. */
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
        label="Commands that run without asking"
        description={
          <>
            For shell commands on Limited. One command per line. A command runs without asking when
            it starts with a line here, word by word (<code>git status</code> allows{" "}
            <code>git status -s</code>, not <code>git push</code>). Commands that chain or redirect
            (<code>;</code>, <code>&amp;&amp;</code>, <code>|</code>, <code>&gt;</code>) are checked
            or ask.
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
  );
}

/** Python (Advanced): the time limit. */
function PythonToolSection() {
  const { data } = useSettings();
  const python = (data ?? DEFAULT_SETTINGS).python;
  const set = useSetPythonSettings();
  return (
    <NumberSetting
      label="Time limit per Python script (seconds)"
      hint="A script still running after this is stopped. 1–3600. Set up and repair Python in Settings → Developer."
      value={python.timeoutSecs}
      min={1}
      max={3600}
      onChange={(timeoutSecs) => set({ timeoutSecs })}
    />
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
