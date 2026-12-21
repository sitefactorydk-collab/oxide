import type { Capability } from "@/bindings";
import { DEFAULT_SETTINGS, useSettings } from "@/features/settings/queries";
import { RowButton, SettingRow } from "@/features/settings/ui";
import { useOpenSettings } from "@/features/settings/useOpenSettings";
import { CAPABILITY_LABELS, LEVEL_LABELS } from "./capabilities";

/**
 * On a Capabilities page (Phase 49): whether chats may use it is a permission, not a setup
 * switch. Shows the default for new chats and opens Settings → Permissions.
 */
export function CapabilityNote({ capability }: { capability: Capability }) {
  const settings = useSettings().data ?? DEFAULT_SETTINGS;
  const openSettings = useOpenSettings();
  const level = settings.capabilities[capability];
  return (
    <SettingRow
      label={`Who may use ${CAPABILITY_LABELS[capability].toLowerCase()}`}
      description={`New chats: ${LEVEL_LABELS[level]}. A project’s page or a chat’s permissions menu (beside the model) can change it for themselves.`}
      control={<RowButton onClick={() => openSettings("permissions")}>Permissions</RowButton>}
    />
  );
}
