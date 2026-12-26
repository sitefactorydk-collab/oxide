import { ChevronDown, Hand, Zap } from "lucide-react";
import type { Capability, CapabilityLevel, CapabilityRow, PermissionMode } from "@/bindings";
import {
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRoot,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import { useOpenSettings } from "@/features/settings/useOpenSettings";
import { cn } from "@/lib/cn";
import {
  CAPABILITY_HINTS,
  CAPABILITY_LABELS,
  LEVEL_HINTS,
  LEVEL_LABELS,
  SOURCE_LABELS,
  levelsFor,
  useChatCapabilities,
} from "./capabilities";
import { MODE_HINTS, MODE_LABELS } from "./labels";
import { usePermissionMode } from "./queries";

function ModeIcon({ mode, className }: { mode: PermissionMode; className?: string }) {
  const Icon = mode === "auto" ? Zap : Hand;
  return <Icon aria-hidden className={className} />;
}

/** The value of the "use the project's / default" choice in a capability's submenu. */
const INHERIT = "inherit";

/**
 * The composer's **permissions** menu (Phase 49): how much Oxide asks (Manual / Auto, kept
 * per chat since Phase 23) and what the AI may use in this chat. Each capability shows its
 * level and where it comes from; a chat's own level can be cleared again.
 */
export function PermissionModeMenu({
  conversationId,
  projectId = null,
  modelSeesImages = true,
}: {
  conversationId?: string;
  /** The chat's project (for a new chat, the project it will be in). */
  projectId?: string | null;
  /** The chat's model sees images (computer use needs that). */
  modelSeesImages?: boolean;
}) {
  const { mode, setMode } = usePermissionMode(conversationId);
  const { rows, setLevel } = useChatCapabilities(conversationId, projectId);
  const openSettings = useOpenSettings();
  const own = rows.some((r) => r.chatLevel !== null);
  const title = `Permission mode: ${MODE_LABELS[mode]}`;
  return (
    <MenuRoot>
      <Tooltip label={MODE_HINTS[mode]}>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label={title}
            className={cn(
              "inline-flex h-8 items-center gap-1 rounded-lg px-2 text-sm transition-colors data-[state=open]:bg-hover",
              mode === "auto"
                ? "bg-accent-soft text-accent hover:bg-accent-soft"
                : "text-fg-muted hover:bg-hover hover:text-fg",
            )}
          >
            <ModeIcon mode={mode} className="size-[17px]" />
            <span className={mode === "auto" ? "font-medium" : undefined}>{MODE_LABELS[mode]}</span>
            {own && (
              <span
                aria-label="This chat has its own permissions"
                className="size-1.5 rounded-full bg-current"
              />
            )}
            <ChevronDown aria-hidden className="size-3.5" />
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent
        align="end"
        side="top"
        collisionPadding={8}
        className="max-h-(--radix-dropdown-menu-content-available-height) w-80 overflow-y-auto"
      >
        <MenuLabel>How much Oxide asks</MenuLabel>
        <MenuRadioGroup value={mode} onValueChange={(v) => setMode(v as PermissionMode)}>
          {(["manual", "auto"] as const).map((m) => (
            <MenuRadioItem key={m} value={m}>
              <span className="flex min-w-0 flex-1 items-start gap-2">
                <ModeIcon mode={m} className="mt-0.5 size-4 shrink-0 text-fg-muted" />
                <span className="flex min-w-0 flex-col">
                  <span>{MODE_LABELS[m]}</span>
                  <span className="text-xs text-fg-subtle">{MODE_HINTS[m]}</span>
                </span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuLabel>Allowed in this chat</MenuLabel>
        {rows.map((r) => (
          <CapabilityItem
            key={r.capability}
            row={r}
            note={
              r.capability === "computer" && !modelSeesImages
                ? "This model can’t see images. Mark it in Settings → Models if it can."
                : undefined
            }
            inProject={projectId !== null || r.projectLevel !== null}
            onChange={(level) => setLevel(r.capability, level)}
          />
        ))}
        <MenuSeparator />
        <MenuItem onSelect={() => openSettings("permissions")}>Permission settings…</MenuItem>
      </MenuContent>
    </MenuRoot>
  );
}

/** One capability: its level and source, with a submenu to change it for this chat. */
function CapabilityItem({
  row,
  note,
  inProject,
  onChange,
}: {
  row: CapabilityRow;
  note?: string;
  inProject: boolean;
  onChange: (level: CapabilityLevel | null) => void;
}) {
  const c: Capability = row.capability;
  const inherited = row.projectLevel ?? row.defaultLevel;
  const inheritLabel = `${inProject && row.projectLevel !== null ? "Project’s" : "Default"} (${LEVEL_LABELS[inherited]})`;
  return (
    <MenuSub>
      <MenuSubTrigger aria-label={`${CAPABILITY_LABELS[c]}: ${LEVEL_LABELS[row.level]}`}>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{CAPABILITY_LABELS[c]}</span>
          {note && <span className="text-xs text-fg-subtle">{note}</span>}
        </span>
        <span
          className={cn(
            "ml-auto pl-2 text-xs",
            row.level === "off" ? "text-fg-subtle" : "font-medium text-fg",
          )}
        >
          {LEVEL_LABELS[row.level]}
          {row.source !== "chat" && (
            <span className="font-normal text-fg-subtle"> · {SOURCE_LABELS[row.source]}</span>
          )}
        </span>
      </MenuSubTrigger>
      <MenuSubContent className="w-72">
        <MenuLabel className="font-normal text-fg-subtle">{CAPABILITY_HINTS[c]}</MenuLabel>
        <MenuRadioGroup
          value={row.chatLevel ?? INHERIT}
          onValueChange={(v) => onChange(v === INHERIT ? null : (v as CapabilityLevel))}
        >
          <MenuRadioItem value={INHERIT}>{inheritLabel}</MenuRadioItem>
          {levelsFor(c, "chat").map((l) => (
            <MenuRadioItem key={l} value={l}>
              <span className="flex min-w-0 flex-col">
                <span>{LEVEL_LABELS[l]}</span>
                {LEVEL_HINTS[l] && <span className="text-xs text-fg-subtle">{LEVEL_HINTS[l]}</span>}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuSubContent>
    </MenuSub>
  );
}
