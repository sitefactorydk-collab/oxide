import {
  ArrowUpCircle,
  Ellipsis,
  KeyRound,
  LogIn,
  Power,
  RotateCw,
  Settings2,
  ShieldCheck,
  Trash2,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import { commands, type BundlePreview, type PluginEntry, type RegistryUpdate } from "@/bindings";
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from "@/components/ui/Menu";
import { ConfigureDialog } from "@/features/extensions/ExtensionsSection";
import { useExtensions } from "@/features/extensions/queries";
import { useMcpServers, useMcpSignIn, useRestartMcpServer } from "@/features/mcp/queries";
import { Button, Switch } from "@/features/mcp/ui";
import { ConfirmDialog } from "@/features/projects/ProjectDialogs";
import { useOpenSettings } from "@/features/settings/useOpenSettings";
import { errorMessage, unwrap } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { BundleInstallDialog, type BundleDialogMode } from "./bundles/BundleInstallDialog";
import { discardBundle, useBundles, useMarketplaces } from "./bundles/queries";
import { OauthClientDialog, RegistryConnectorDialog } from "./catalogue/ConnectorDialogs";
import { idName, SOURCE_LABEL, statusDotClass, statusLabel, toolsLabel } from "./labels";
import { PluginIcon } from "./PluginIcon";
import { useRemovePlugin, useSetPluginEnabled } from "./queries";

const REMOVE_BODY: Record<PluginEntry["kind"], string> = {
  connector: "It’s taken out of oxide_config.json and its server stops.",
  extension: "Its server stops, and its files, settings and saved keys are removed.",
  skill: "Its folder and every file in it are deleted.",
  builtIn: "",
  bundle:
    "Its skills and connectors are removed with it, and so are its files, its settings and the secrets it saved.",
};

const run = (p: Promise<unknown>, done?: string) =>
  p.then(() => done && toast(done)).catch((e: unknown) => toast(errorMessage(e), "error"));

/** One row: icon, name, tag, status, tools, the fix (when it needs attention), switch, ⋯. */
export function PluginRow({
  entry,
  selected,
  attention,
  update,
  nested,
  partOf,
  onOpen,
}: {
  entry: PluginEntry;
  selected: boolean;
  /** Listed under its plugin bundle (indented). */
  nested?: boolean;
  /** Part of a bundle that isn't shown beside it: the bundle's name. */
  partOf?: string;
  /** A connector from the MCP Registry with a newer version there. */
  update?: RegistryUpdate;
  /** Listed under "Needs attention": show the problem and its fix. */
  attention?: boolean;
  onOpen: () => void;
}) {
  const setEnabled = useSetPluginEnabled();
  const remove = useRemovePlugin();
  const signIn = useMcpSignIn();
  const restart = useRestartMcpServer();
  const openSettings = useOpenSettings();
  const { data: servers } = useMcpServers();
  const { data: extensions } = useExtensions();
  const [configuring, setConfiguring] = useState(false);
  const [confirm, setConfirm] = useState(false);
  /** The registry connector's dialog: its settings, or an update to this version. */
  const [registryDialog, setRegistryDialog] = useState<{ version?: string } | null>(null);
  const [oauth, setOauth] = useState(false);
  const [bundleDialog, setBundleDialog] = useState<{
    preview: BundlePreview;
    mode: BundleDialogMode;
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const { data: bundles } = useBundles();
  const { data: markets } = useMarketplaces();
  const bundle =
    entry.kind === "bundle" ? bundles.find((b) => `bundle:${b.id}` === entry.id) : undefined;
  const bundleUpdate =
    !!bundle?.marketplace &&
    markets
      .find((m) => m.name === bundle.marketplace)
      ?.plugins.some((p) => p.name === bundle.name && p.update) === true;
  const openBundle = (mode: BundleDialogMode) => {
    if (!bundle) return;
    setChecking(true);
    unwrap(
      mode === "settings"
        ? commands.previewBundleSettings(bundle.id)
        : commands.previewBundleUpdate(bundle.id),
    )
      .then((preview) => {
        if (mode === "update" && preview.unchanged) {
          discardBundle(preview.stagingId);
          toast(`${entry.name} is up to date.`);
          return;
        }
        setBundleDialog({ preview, mode });
      })
      .catch((e: unknown) => toast(errorMessage(e), "error"))
      .finally(() => setChecking(false));
  };
  const server = entry.server ? servers.find((s) => s.name === entry.server) : undefined;
  const ext =
    entry.kind === "extension" ? extensions.find((e) => e.name === idName(entry.id)) : undefined;
  const tools = toolsLabel(entry.tools);
  const canSignIn =
    entry.server !== null && (entry.status === "needsSignIn" || server?.signedIn === true);

  const toggle = (on: boolean) => void run(setEnabled.mutateAsync({ id: entry.id, enabled: on }));
  const configure = () => (ext?.info ? setConfiguring(true) : onOpen());

  const fix = (() => {
    if (!attention) return null;
    switch (entry.status) {
      case "needsSignIn":
        return entry.server ? (
          <Button
            primary
            disabled={signIn.isPending}
            onClick={() =>
              void run(signIn.mutateAsync(entry.server ?? ""), `Signed in to ${entry.name}.`)
            }
          >
            <LogIn />
            {signIn.isPending ? "Waiting for the browser…" : "Sign in"}
          </Button>
        ) : null;
      case "needsTrust":
        return (
          <Button onClick={onOpen}>
            <ShieldCheck />
            Review
          </Button>
        );
      case "needsSetup":
        return entry.kind === "builtIn" ? (
          <Button onClick={() => openSettings(entry.settings ?? "general")}>
            <Wrench />
            Set up
          </Button>
        ) : (
          <Button onClick={configure}>
            <Wrench />
            Set up
          </Button>
        );
      case "failed":
        return entry.server ? (
          <Button
            disabled={restart.isPending}
            onClick={() => void run(restart.mutateAsync(entry.server ?? ""))}
          >
            <RotateCw />
            Restart
          </Button>
        ) : entry.kind === "builtIn" ? (
          <Button onClick={() => openSettings(entry.settings ?? "general")}>
            <Settings2 />
            Settings
          </Button>
        ) : null;
      default:
        return null;
    }
  })();

  return (
    <li
      aria-label={entry.name}
      className={cn(
        "flex items-center gap-3 px-3 py-2.5 transition-colors",
        nested && "py-2 pl-10",
        selected ? "bg-active" : "hover:bg-hover",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Show ${entry.name}`}
        aria-current={selected ? "true" : undefined}
        className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none"
      >
        <PluginIcon entry={entry} className={nested ? "size-7" : undefined} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="truncate text-md font-medium text-fg">{entry.name}</span>
            <span className="rounded-md bg-sunken px-1.5 py-0.5 text-xs text-fg-muted">
              {SOURCE_LABEL[entry.source]}
            </span>
          </span>
          <span className="mt-0.5 block truncate text-sm text-fg-muted" title={entry.description}>
            {entry.description}
          </span>
          {partOf && (
            <span className="mt-0.5 block text-xs text-fg-subtle">Part of the plugin {partOf}</span>
          )}
          {attention && entry.problem && (
            <span className="mt-0.5 block text-sm text-danger">{entry.problem}</span>
          )}
        </span>
        <span className="hidden shrink-0 flex-col items-end gap-0.5 text-sm sm:flex">
          <span
            className="inline-flex items-center gap-1.5 text-fg-muted"
            data-testid="plugin-status"
          >
            <span aria-hidden className={cn("size-2 rounded-full", statusDotClass(entry.status))} />
            {statusLabel(entry)}
          </span>
          {(tools ?? entry.note) && (
            <span className="max-w-[16rem] truncate text-xs text-fg-subtle">
              {[tools, entry.note].filter(Boolean).join(" · ")}
            </span>
          )}
        </span>
      </button>
      {fix}
      {bundleUpdate && !fix && (
        <Button
          label={`Update ${entry.name}`}
          disabled={checking}
          onClick={() => openBundle("update")}
        >
          <ArrowUpCircle />
          {checking ? "Downloading…" : "Update"}
        </Button>
      )}
      {update && !fix && (
        <Button
          label={`Update ${entry.name} to ${update.latest}`}
          onClick={() => setRegistryDialog({ version: update.latest })}
        >
          <ArrowUpCircle />
          Update
        </Button>
      )}
      {entry.canToggle ? (
        <Switch
          checked={entry.enabled}
          label={entry.name}
          disabled={setEnabled.isPending}
          onChange={toggle}
        />
      ) : (
        <span className="w-10" aria-hidden />
      )}
      <MenuRoot>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label={`More for ${entry.name}`}
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-hover hover:text-fg"
          >
            <Ellipsis className="size-4" />
          </button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem onSelect={onOpen}>Details</MenuItem>
          {entry.kind === "extension" && ext?.info && (
            <MenuItem onSelect={() => setConfiguring(true)}>
              <Settings2 />
              Configure…
            </MenuItem>
          )}
          {bundle && bundle.fields.length > 0 && (
            <MenuItem onSelect={() => openBundle("settings")}>
              <Settings2 />
              Settings…
            </MenuItem>
          )}
          {bundle?.marketplace && (
            <MenuItem onSelect={() => openBundle("update")}>
              <ArrowUpCircle />
              {bundleUpdate ? "Update…" : "Check for updates"}
            </MenuItem>
          )}
          {entry.registry && (
            <MenuItem onSelect={() => setRegistryDialog({})}>
              <Settings2 />
              Change settings…
            </MenuItem>
          )}
          {update && (
            <MenuItem onSelect={() => setRegistryDialog({ version: update.latest })}>
              <ArrowUpCircle />
              Update to {update.latest}…
            </MenuItem>
          )}
          {entry.kind === "connector" && entry.source === "remote" && (
            <MenuItem onSelect={() => setOauth(true)}>
              <KeyRound />
              OAuth client…
            </MenuItem>
          )}
          {entry.settings && (
            <MenuItem onSelect={() => openSettings(entry.settings ?? "general")}>
              <Settings2 />
              Open settings
            </MenuItem>
          )}
          {canSignIn && (
            <MenuItem
              onSelect={() =>
                void run(signIn.mutateAsync(entry.server ?? ""), `Signed in to ${entry.name}.`)
              }
            >
              <LogIn />
              Sign in again
            </MenuItem>
          )}
          {entry.canToggle && (
            <MenuItem onSelect={() => toggle(!entry.enabled)}>
              <Power />
              {entry.enabled ? "Turn off" : "Turn on"}
            </MenuItem>
          )}
          {entry.removable && (
            <>
              <MenuSeparator />
              <MenuItem danger onSelect={() => setConfirm(true)}>
                <Trash2 />
                Remove…
              </MenuItem>
            </>
          )}
        </MenuContent>
      </MenuRoot>
      {configuring && ext?.info && (
        <ConfigureDialog ext={ext} info={ext.info} onClose={() => setConfiguring(false)} />
      )}
      {registryDialog && (
        <RegistryConnectorDialog
          server={entry.name}
          version={registryDialog.version}
          onClose={() => setRegistryDialog(null)}
        />
      )}
      {oauth && <OauthClientDialog server={entry.name} onClose={() => setOauth(false)} />}
      {bundleDialog && (
        <BundleInstallDialog
          preview={bundleDialog.preview}
          mode={bundleDialog.mode}
          onClose={() => setBundleDialog(null)}
        />
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Remove ${entry.name}?`}
        body={REMOVE_BODY[entry.kind]}
        confirmLabel="Remove"
        onConfirm={() => void run(remove.mutateAsync(entry.id), `Removed ${entry.name}.`)}
      />
    </li>
  );
}
