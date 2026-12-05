import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { commands, type BundlePreview, type ExtensionPreview } from "@/bindings";
import { InstallDialog } from "@/features/extensions/ExtensionsSection";
import {
  discardExtension,
  pickPaths,
  useAddSkill,
  usePreviewExtension,
} from "@/features/extensions/queries";
import { SkillDialog } from "@/features/extensions/SkillsSection";
import { useExtensionDrop } from "@/features/extensions/store";
import type { NewChatState } from "@/features/desktop/keys";
import { ServerForm } from "@/features/mcp/ConnectorsSection";
import { ImportDialog } from "@/features/mcp/ImportDialog";
import { Modal } from "@/features/projects/ProjectDialogs";
import { errorMessage, unwrap } from "@/lib/api";
import { toast } from "@/lib/toast";
import { BundleInstallDialog } from "./bundles/BundleInstallDialog";
import { MarketplacesDialog } from "./bundles/MarketplacesDialog";
import { CatalogueDialog } from "./catalogue/CatalogueDialog";
import { droppedKind } from "./filter";

/** The start of the chat "Create a skill with Oxide" opens (models save skills with `save_skill`). */
export const CREATE_SKILL_PROMPT =
  "Help me create a skill. Ask me what it should do and when it should be used, then save it with save_skill. The skill: ";

export interface AddFlows {
  /** Installs dropped or picked paths: bundles open their install dialog, the rest are skills. */
  addPaths: (paths: string[]) => void;
  upload: () => void;
  addFolder: () => void;
  /** The connector catalogue: Oxide's suggestions and the MCP Registry (Phase 28b). */
  browse: () => void;
  /** Plugin marketplaces in Claude Code's format (Phase 28c). */
  marketplaces: () => void;
  addConnector: () => void;
  importClaude: () => void;
  writeSkill: () => void;
  createWithOxide: () => void;
  busy: boolean;
  /** The dialogs the flows open; render once. */
  dialogs: ReactNode;
}

/** Everything the Add menu and drops do, with their dialogs. */
export function useAddFlows(): AddFlows {
  const preview = usePreviewExtension();
  const addSkill = useAddSkill();
  const navigate = useNavigate();
  const [opened, setOpened] = useState<ExtensionPreview | null>(null);
  const [connector, setConnector] = useState(false);
  const [importing, setImporting] = useState(false);
  const [writing, setWriting] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [markets, setMarkets] = useState(false);
  const [bundle, setBundle] = useState<BundlePreview | null>(null);
  const [checking, setChecking] = useState(0);
  const pending = useExtensionDrop((s) => s.pending);

  const { mutate: openBundle } = preview;
  const openExtension = useCallback(
    (path: string) => {
      openBundle(path, {
        onSuccess: setOpened,
        onError: (e) => toast(`Couldn’t open the extension: ${errorMessage(e)}`, "error"),
      });
    },
    [openBundle],
  );

  const { mutateAsync: addSkillAt } = addSkill;
  const addPaths = useCallback(
    (paths: string[]) => {
      for (const p of paths) {
        if (droppedKind(p) === "extension") {
          openExtension(p);
          continue;
        }
        // A zip or folder with .claude-plugin/plugin.json is a plugin bundle; else a skill.
        setChecking((n) => n + 1);
        unwrap(commands.previewBundleFile(p))
          .then((preview) => {
            if (preview) {
              setBundle(preview);
              return;
            }
            return addSkillAt(p).then((s) => toast(`Added the skill “${s.name}”.`));
          })
          .catch((e: unknown) => toast(errorMessage(e), "error"))
          .finally(() => setChecking((n) => n - 1));
      }
    },
    [openExtension, addSkillAt],
  );

  // A bundle dropped on a chat (or opened elsewhere) waits for this page.
  useEffect(() => {
    if (pending === null) return;
    const p = useExtensionDrop.getState().take();
    if (p) openExtension(p);
  }, [pending, openExtension]);

  const pick = (kind: "plugin" | "folder") => {
    pickPaths(kind)
      .then(addPaths)
      .catch((e: unknown) => toast(errorMessage(e), "error"));
  };

  const dialogs = (
    <>
      {opened && (
        <InstallDialog
          preview={opened}
          onClose={(installed) => {
            if (!installed) discardExtension(opened.stagingId);
            setOpened(null);
          }}
        />
      )}
      <Modal
        open={connector}
        onOpenChange={setConnector}
        title="Add a connector"
        description="A local MCP server runs a command on your computer with your permissions; a remote one is reached at its URL. Add only servers you trust."
        wide
      >
        <div className="min-h-0 overflow-y-auto">
          <ServerForm onDone={() => setConnector(false)} />
        </div>
      </Modal>
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
      {writing && <SkillDialog folder={null} onClose={() => setWriting(false)} />}
      {browsing && <CatalogueDialog onClose={() => setBrowsing(false)} />}
      {markets && <MarketplacesDialog onClose={() => setMarkets(false)} />}
      {bundle && (
        <BundleInstallDialog
          preview={bundle}
          mode={bundle.installedVersion !== null ? "update" : "install"}
          onClose={() => setBundle(null)}
        />
      )}
    </>
  );

  return {
    addPaths,
    upload: () => pick("plugin"),
    addFolder: () => pick("folder"),
    browse: () => setBrowsing(true),
    marketplaces: () => setMarkets(true),
    addConnector: () => setConnector(true),
    importClaude: () => setImporting(true),
    writeSkill: () => setWriting(true),
    // A new chat with the start of the request in the composer; the model saves the skill
    // with save_skill, which always asks first.
    createWithOxide: () =>
      navigate("/new", { state: { draft: CREATE_SKILL_PROMPT } satisfies NewChatState }),
    busy: preview.isPending || addSkill.isPending || checking > 0,
    dialogs,
  };
}
