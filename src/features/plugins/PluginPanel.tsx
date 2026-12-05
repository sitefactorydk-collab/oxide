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
import { Button } from "@/features/mcp/ui";
import { useOpenSettings } from "@/features/settings/useOpenSettings";
import { errorMessage } from "@/lib/api";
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
  }
}

function Missing({ what }: { what: string }) {
  return <p className="text-fg-muted">{what}</p>;
}

function ConnectorBody({ entry }: { entry: PluginEntry }) {
  const { data: servers, isPending } = useMcpServers();
  const server = servers.find((s) => s.name === entry.server);
  if (!server) return <Missing what={isPending ? "Loading…" : "This server is gone."} />;
  return <ServerCard server={server} defaultOpen />;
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
