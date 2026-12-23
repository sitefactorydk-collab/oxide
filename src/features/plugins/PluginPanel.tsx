import { Settings2, X } from "lucide-react";
import type { PluginEntry } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { ExtensionCard } from "@/features/extensions/ExtensionsSection";
import { useExtensions, useSkill } from "@/features/extensions/queries";
import { SkillRow } from "@/features/extensions/SkillsSection";
import {
  BuiltInBrowserServer,
  BuiltInChromeServer,
  ServerCard,
} from "@/features/mcp/ConnectorsSection";
import { useMcpServers } from "@/features/mcp/queries";
import { ServerDetails } from "@/features/mcp/ServerDetails";
import { Button, Switch } from "@/features/mcp/ui";
import { DEFAULT_SETTINGS, useSetToolSettings, useSettings } from "@/features/settings/queries";
import { useOpenSettings } from "@/features/settings/useOpenSettings";
import { errorMessage } from "@/lib/api";
import { useBundles } from "./bundles/queries";
import { idName, SOURCE_LABEL } from "./labels";
import { PluginIcon } from "./PluginIcon";

/** The side panel: what Settings showed for this kind, beside the list. */
export function PluginPanel({ entry, onClose }: { entry: PluginEntry; onClose: () => void }) {
  return (
    <aside
      aria-label={`${entry.name} details`}
      className="flex w-[min(460px,45%)] shrink-0 flex-col border-l border-line bg-app"
    >
      <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <PluginIcon entry={entry} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-medium text-fg">{entry.name}</h2>
          <p className="text-sm text-fg-subtle">{SOURCE_LABEL[entry.source]}</p>
        </div>
        <IconButton label="Close details" onClick={onClose}>
          <X className="size-[18px]" />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <PanelBody entry={entry} />
      </div>
    </aside>
  );
}

function PanelBody({ entry }: { entry: PluginEntry }) {
  switch (entry.kind) {
    case "connector":
      return <ConnectorBody entry={entry} />;
    case "extension":
      return <ExtensionBody entry={entry} />;
    case "skill":
      return <SkillBody entry={entry} />;
    case "builtIn":
      return <BuiltInBody entry={entry} />;
    case "bundle":
      return <BundleBody entry={entry} />;
  }
}

function Missing({ what }: { what: string }) {
  return <p className="text-fg-muted">{what}</p>;
}

function ConnectorBody({ entry }: { entry: PluginEntry }) {
  const { data: servers, isPending } = useMcpServers();
  const server = servers.find((s) => s.name === entry.server);
  if (!server) return <Missing what={isPending ? "Loading…" : "This server is gone."} />;
  return (
    <div className="flex flex-col gap-4">
      <ConnectorTrust server={server.name} />
      <ServerCard server={server} defaultOpen />
    </div>
  );
}

/**
 * Whether a connector's tools ask (Phase 49, in place of "allowed everywhere"): trusted, its
 * tools run without asking in every chat (a chat's or project's "Ask" still wins); and,
 * for all connectors, whether tools marked read-only run without asking.
 */
function ConnectorTrust({ server }: { server: string }) {
  const tools = (useSettings().data ?? DEFAULT_SETTINGS).tools;
  const set = useSetToolSettings();
  const trusted = tools.trustedConnectors.includes(server);
  return (
    <section
      aria-label={`${server} approvals`}
      className="flex flex-col gap-3 rounded-xl border border-line bg-raised p-4"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-base text-fg">Runs without asking</p>
          <p className="text-sm text-fg-subtle">
            Its tools run in every chat without a card, and its scripts without the safety check. A
            chat or project can still set one of them to ask; Always ask in Settings → Permissions
            still wins.
          </p>
        </div>
        <Switch
          checked={trusted}
          label={`${server} runs without asking`}
          onChange={(on) =>
            set({
              trustedConnectors: on
                ? [...new Set([...tools.trustedConnectors, server])]
                : tools.trustedConnectors.filter((t) => t !== server),
            })
          }
        />
      </div>
      <div className="flex items-start gap-3 border-t border-line pt-3">
        <div className="min-w-0 flex-1">
          <p className="text-base text-fg">Read-only tools run without asking</p>
          <p className="text-sm text-fg-subtle">
            For every connector: tools whose server marks them as read-only (readOnlyHint). The hint
            comes from the server, so only turn this on if you trust your servers.
          </p>
        </div>
        <Switch
          checked={tools.autoAllowReadOnly}
          label="Read-only connector tools run without asking"
          onChange={(autoAllowReadOnly) => set({ autoAllowReadOnly })}
        />
      </div>
    </section>
  );
}

function ExtensionBody({ entry }: { entry: PluginEntry }) {
  const { data: extensions, isPending } = useExtensions();
  const { data: servers } = useMcpServers();
  const ext = extensions.find((e) => e.name === idName(entry.id));
  if (!ext) return <Missing what={isPending ? "Loading…" : "This extension is gone."} />;
  const server = servers.find((s) => s.name === ext.name);
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label="Installed extensions" className="flex flex-col gap-3">
        <ExtensionCard ext={ext} />
      </ul>
      {server && server.status === "running" && (
        <section
          aria-label={`${entry.name} tools`}
          className="overflow-hidden rounded-xl border border-line bg-raised"
        >
          <ServerDetails server={server} />
        </section>
      )}
    </div>
  );
}

function SkillBody({ entry }: { entry: PluginEntry }) {
  // The skill's own details (fetched fresh), not the cached list, which may be older than
  // the plugin list (a skill added elsewhere).
  const detail = useSkill(entry.folder ?? idName(entry.id));
  if (!detail.data) {
    return <Missing what={detail.error ? errorMessage(detail.error) : "Loading…"} />;
  }
  const skill = detail.data.skill;
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label="Skills" className="flex flex-col gap-2">
        <SkillRow skill={skill} />
      </ul>
      <section aria-label="SKILL.md" className="rounded-xl border border-line bg-raised">
        <h3 className="border-b border-line px-4 py-2 font-mono text-sm text-fg-muted">SKILL.md</h3>
        <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words px-4 py-3 font-mono text-sm leading-5 text-fg">
          {detail.data.body.trim() || "(no instructions)"}
        </pre>
      </section>
      {detail.data.fileList.length > 0 && (
        <section aria-label="Files">
          <h3 className="mb-1.5 text-sm font-medium text-fg-muted">Files</h3>
          <ul className="flex flex-col gap-0.5 font-mono text-sm text-fg-muted">
            {detail.data.fileList.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function BuiltInBody({ entry }: { entry: PluginEntry }) {
  const openSettings = useOpenSettings();
  const section = entry.settings ?? "general";
  return (
    <div className="flex flex-col gap-4">
      {section === "chrome" ? (
        <BuiltInChromeServer />
      ) : section === "browser" ? (
        <BuiltInBrowserServer />
      ) : (
        <p className="text-base text-fg-muted">{entry.description}</p>
      )}
      {entry.problem && <p className="text-sm text-danger">{entry.problem}</p>}
      <div>
        <Button onClick={() => openSettings(section)}>
          <Settings2 />
          Open {entry.name} settings
        </Button>
      </div>
    </div>
  );
}

function BundleBody({ entry }: { entry: PluginEntry }) {
  const { data: bundles, isPending } = useBundles();
  const b = bundles.find((x) => `bundle:${x.id}` === entry.id);
  if (!b) return <Missing what={isPending ? "Loading…" : "This plugin is gone."} />;
  const row = "flex gap-3 py-1.5";
  const key = "w-28 shrink-0 text-fg-subtle";
  return (
    <div className="flex flex-col gap-5 text-base">
      {b.description && <p className="text-fg-muted">{b.description}</p>}
      <dl className="divide-y divide-line rounded-xl border border-line bg-raised px-4 py-1 text-sm">
        {b.version && (
          <div className={row}>
            <dt className={key}>Version</dt>
            <dd className="text-fg">{b.version}</dd>
          </div>
        )}
        {b.author && (
          <div className={row}>
            <dt className={key}>By</dt>
            <dd className="text-fg">{b.author}</dd>
          </div>
        )}
        <div className={row}>
          <dt className={key}>From</dt>
          <dd className="text-fg">
            {b.marketplace ? `The ${b.marketplace} marketplace` : "A file"}
          </dd>
        </div>
        <div className={row}>
          <dt className={key}>Updated</dt>
          <dd className="text-fg">{new Date(b.updatedAt).toLocaleString()}</dd>
        </div>
        <div className={row}>
          <dt className={key}>Files</dt>
          <dd className="break-all font-mono text-fg">{b.path}</dd>
        </div>
      </dl>
      <section aria-label="Its parts">
        <h3 className="mb-1.5 text-sm font-medium text-fg-muted">Its parts</h3>
        <ul className="flex flex-col gap-1 text-sm text-fg">
          {b.skills.map((s) => (
            <li key={`skill:${s}`}>Skill: {s}</li>
          ))}
          {b.servers.map((s) => (
            <li key={`server:${s}`}>Connector: {s}</li>
          ))}
        </ul>
        <p className="mt-1.5 text-sm text-fg-subtle">
          Each part has its own switch in the list; Remove takes them all.
        </p>
      </section>
      {b.fields.length > 0 && (
        <section aria-label="Settings">
          <h3 className="mb-1.5 text-sm font-medium text-fg-muted">Settings</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {b.fields.map((f) => (
              <li key={f.key}>
                <span className="text-fg">{f.title}</span>
                <span className="text-fg-muted">
                  {": "}
                  {f.sensitive ? "kept in your keychain" : (f.value ?? f.default ?? "not set")}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-sm text-fg-subtle">
            Change them with ⋯ → Settings… in the list.
          </p>
        </section>
      )}
      {b.unused.length > 0 && (
        <section aria-label="Not used by Oxide">
          <h3 className="mb-1.5 text-sm font-medium text-fg-muted">Not used by Oxide</h3>
          <ul className="list-disc space-y-0.5 pl-5 text-sm text-fg-muted">
            {b.unused.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
        </section>
      )}
      {entry.problem && <p className="text-sm text-danger">{entry.problem}</p>}
    </div>
  );
}
