import { Check, Keyboard } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { commands, type ShortcutStatus } from "@/bindings";
import { DEFAULT_SETTINGS, useSetDesktopSettings, useSettings } from "@/features/settings/queries";
import { RowButton, SettingBlock, SettingRow, SettingsGroup, Toggle } from "@/features/settings/ui";
import { errorMessage, unwrap } from "@/lib/api";
import { cn } from "@/lib/cn";
import { isMacLike } from "@/lib/platform";
import { toast } from "@/lib/toast";
import { useDesktopStatus } from "./queries";
import { DEFAULT_QUICK_ENTRY_SHORTCUT, formatShortcut, shortcutFromKeys } from "./shortcut";

/** Settings → Desktop app: tray, quick entry, start at login, notifications and links. */
export function DesktopSection() {
  const { data } = useSettings();
  const desktop = (data ?? DEFAULT_SETTINGS).desktop;
  const set = useSetDesktopSettings();
  const status = useDesktopStatus().data;

  return (
    <>
      <SettingsGroup title="Window">
        <Toggle
          label="Keep Oxide in the tray when its window is closed"
          hint="Closing the window leaves Oxide running, so quick entry and replies keep working."
          more="Quit from the tray icon. When this is off, closing the window quits Oxide."
          checked={desktop.closeToTray}
          onChange={(closeToTray) => set({ closeToTray })}
        />
        <Toggle
          label="Start Oxide when you log in"
          hint="Oxide starts in the tray without opening its window."
          checked={desktop.launchAtLogin}
          onChange={(launchAtLogin) => set({ launchAtLogin })}
        >
          {status?.launchAtLoginError && (
            <p role="alert" className="text-sm text-danger">
              {status.launchAtLoginError}
            </p>
          )}
        </Toggle>
      </SettingsGroup>
      <SettingsGroup title="Quick entry">
        <Toggle
          label="Quick entry"
          hint="A shortcut that works in any app opens a small box to ask Oxide something."
          more="Press Enter and the chat opens in Oxide’s window. It can attach a screenshot of your screen."
          checked={desktop.quickEntry}
          onChange={(quickEntry) => set({ quickEntry })}
        />
        {desktop.quickEntry && (
          <ShortcutField
            value={desktop.quickEntryShortcut}
            status={status?.shortcut}
            onChange={(quickEntryShortcut) => set({ quickEntryShortcut })}
          />
        )}
      </SettingsGroup>
      <SettingsGroup title="Notifications">
        <Toggle
          label="Notifications"
          hint="Tell me when a reply finishes or a tool needs my approval while Oxide isn’t in front."
          checked={desktop.notifications}
          onChange={(notifications) => set({ notifications })}
        />
        <SettingRow
          label="Test notification"
          description="Check that notifications reach you."
          control={
            <RowButton
              onClick={() =>
                void unwrap(commands.testNotification()).then(
                  () =>
                    toast(
                      "Test notification sent. Don’t see it? Check Windows’ notification settings.",
                    ),
                  (e: unknown) => toast(errorMessage(e), "error"),
                )
              }
            >
              Send a test notification
            </RowButton>
          }
        />
      </SettingsGroup>
      <SettingsGroup title="Links">
        <LinksNote
          scheme={status?.deepLinkScheme ?? "oxide"}
          devBuild={status?.devBuild ?? false}
        />
      </SettingsGroup>
    </>
  );
}

function ShortcutField({
  value,
  status,
  onChange,
}: {
  value: string;
  status: ShortcutStatus | undefined;
  onChange: (shortcut: string) => void;
}) {
  const [recording, setRecording] = useState(false);
  const boxRef = useRef<HTMLButtonElement>(null);
  const active = status?.active === value;
  const error = status?.wanted === value ? status.error : null;

  // While recording, every key goes to the recorder first: a window capture listener runs
  // before the Settings dialog's own (document capture) Esc handler, so Esc cancels the
  // recording instead of closing Settings.
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  useEffect(() => {
    if (!recording) return;
    boxRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        setRecording(false);
        return;
      }
      const next = shortcutFromKeys(e);
      if (next) {
        setRecording(false);
        if (next !== latest.current.value) latest.current.onChange(next);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording]);

  return (
    <SettingRow
      label="Shortcut"
      description={
        recording ? (
          "Hold one or more modifier keys and press a key. Esc cancels."
        ) : error ? (
          <span role="alert" className="text-danger">
            {error}
          </span>
        ) : (
          "Press it again, or click elsewhere, to close quick entry. Esc closes it too."
        )
      }
      control={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            ref={boxRef}
            type="button"
            aria-label={recording ? "Press the new shortcut" : "Quick entry shortcut"}
            onClick={() => setRecording(true)}
            onBlur={() => setRecording(false)}
            className={cn(
              "inline-flex h-9 min-w-40 items-center gap-2 rounded-lg border px-3 font-mono text-base",
              recording
                ? "border-accent bg-accent-soft text-fg"
                : "border-line bg-raised text-fg hover:bg-hover",
            )}
          >
            <Keyboard className="size-4 shrink-0 text-fg-subtle" />
            {recording ? "Press keys…" : formatShortcut(value, isMacLike)}
          </button>
          {!recording && (
            <button
              type="button"
              onClick={() => setRecording(true)}
              className="h-9 rounded-lg px-2.5 text-sm text-fg-muted hover:bg-hover hover:text-fg"
            >
              Change
            </button>
          )}
          {!recording && value !== DEFAULT_QUICK_ENTRY_SHORTCUT && (
            <button
              type="button"
              onClick={() => onChange(DEFAULT_QUICK_ENTRY_SHORTCUT)}
              className="h-9 rounded-lg px-2.5 text-sm text-fg-muted hover:bg-hover hover:text-fg"
            >
              Reset to {formatShortcut(DEFAULT_QUICK_ENTRY_SHORTCUT, isMacLike)}
            </button>
          )}
          {active && !recording && (
            <span className="inline-flex items-center gap-1 text-sm text-success">
              <Check className="size-4" /> Active
            </span>
          )}
        </div>
      }
    />
  );
}

function LinksNote({ scheme, devBuild }: { scheme: string; devBuild: boolean }) {
  return (
    <SettingBlock label="Links that open Oxide">
      <ul className="flex flex-col gap-1 rounded-lg bg-sunken px-3 py-2 font-mono text-sm text-fg-muted">
        <li>{scheme}://new?q=Hello</li>
        <li>{scheme}://chat/&lt;chat id&gt;</li>
        <li>{scheme}://settings/desktop</li>
      </ul>
      {devBuild && (
        <p className="mt-3 text-sm text-fg-subtle">
          This is a development build: links and start at login run the development binary, which
          needs the dev server running.
        </p>
      )}
    </SettingBlock>
  );
}
