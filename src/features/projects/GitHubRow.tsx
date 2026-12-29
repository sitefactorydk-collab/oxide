import { ExternalLink, FolderPlus, GitBranch } from "lucide-react";
import { useState } from "react";
import type { Project, ProjectGitHubFolder } from "@/bindings";
import { GitHubContent } from "@/features/github/GitHubPanel";
import { useGitHubStatus, useProjectGitHub } from "@/features/github/queries";
import { Button } from "@/features/mcp/ui";
import { pickFolder } from "@/features/workspace/queries";
import { errorMessage } from "@/lib/api";
import { openExternal } from "@/lib/links";
import { toast } from "@/lib/toast";
import { field, Modal } from "./ProjectDialogs";
import { useAddProjectFolder } from "./queries";
import { RowAction, SideRow } from "./SideRow";

/** The folder the project's repository is for: the linked one, else the only one. */
function mainFolder(folders: ProjectGitHubFolder[]): ProjectGitHubFolder | undefined {
  return folders.find((f) => f.repo) ?? (folders.length === 1 ? folders[0] : undefined);
}

/**
 * The project's repository on GitHub (Phase 58): one, for one of its linked folders. The row
 * says which and how much there is to push; its window has the panel apps and games have.
 */
export function GitHubRow({ project }: { project: Project }) {
  const { data: folders, error } = useProjectGitHub(project.id);
  const [open, setOpen] = useState(false);
  const main = folders && mainFolder(folders);
  const linked = main?.repo && !main.git && !main.missing ? main : undefined;
  // Worked out without asking GitHub.
  const { data: status } = useGitHubStatus(linked?.id ?? "", false, true, 0);
  const changes = linked ? (status?.changes.length ?? 0) : 0;
  const repo = main?.git ? (main.git.repo ?? "Under git") : main?.repo;
  // The row is narrow: what waits comes first, and the window has the owner's name.
  const note = repo
    ? [changes > 0 && `${changes} to push`, repo.split("/").at(-1)].filter(Boolean).join(" · ")
    : folders && "Not connected";
  return (
    <>
      <SideRow
        icon={GitBranch}
        name="GitHub"
        note={note}
        error={error && errorMessage(error)}
        onOpen={() => setOpen(true)}
        action={
          <RowAction
            label={repo ? "Open GitHub" : "Connect to GitHub"}
            onClick={() => setOpen(true)}
          >
            {repo ? "Open" : "Connect"}
          </RowAction>
        }
      />
      <Modal
        open={open}
        onOpenChange={setOpen}
        size="window"
        title="GitHub"
        description="Keep a folder of this project in a repository. You decide when to push and pull."
      >
        <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1 pb-1 text-base">
          {folders && <Folders project={project} folders={folders} />}
        </div>
      </Modal>
    </>
  );
}

function Folders({ project, folders }: { project: Project; folders: ProjectGitHubFolder[] }) {
  const [picked, setPicked] = useState("");
  const add = useAddProjectFolder(project.id);
  const main = mainFolder(folders);
  // The project has one repository: with it, there is nothing to choose.
  const folder = main ?? folders.find((f) => f.id === picked);
  const link = async () => {
    try {
      const path = await pickFolder();
      if (path) await add.mutateAsync(path);
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };
  if (folders.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-fg-muted">
          A repository holds the files of a folder on your computer, and this project has none yet.
          Chats in the project can work in the folder you link.
        </p>
        <Button primary disabled={add.isPending} onClick={() => void link()}>
          <FolderPlus />
          Link a folder…
        </Button>
      </div>
    );
  }
  return (
    <>
      {folders.length > 1 && !main && (
        <label className="flex flex-col gap-1.5 text-sm font-medium text-fg-muted">
          Which folder goes to GitHub?
          <select
            value={picked}
            onChange={(e) => setPicked(e.target.value)}
            className={`${field} h-10`}
          >
            <option value="">Choose a folder</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id} title={f.path}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {folder && (
        <>
          <p className="-mb-2 shrink-0 truncate text-sm text-fg-subtle" title={folder.path}>
            Folder: {folder.path}
          </p>
          <FolderOnGitHub key={folder.id} project={project} folder={folder} />
        </>
      )}
    </>
  );
}

function FolderOnGitHub({ project, folder }: { project: Project; folder: ProjectGitHubFolder }) {
  if (folder.missing) {
    return (
      <p role="alert" className="text-danger">
        The folder isn’t there any more. If you moved it, unlink it under Context and link it again.
      </p>
    );
  }
  const { git } = folder;
  if (git) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-md text-fg">
          <span className="font-medium">{git.repo ?? "No repository on GitHub"}</span>
          {git.branch && <span className="text-fg-subtle"> · {git.branch}</span>}
        </p>
        <p className="text-fg-muted">
          This folder is under git. Push and pull with git, as you do now: Oxide would leave your
          local git behind.
        </p>
        {git.htmlUrl && (
          <Button onClick={() => openExternal(git.htmlUrl ?? "")}>
            <ExternalLink />
            Open on GitHub
          </Button>
        )}
      </div>
    );
  }
  return (
    <>
      {folder.game && (
        <p className="text-fg-muted">
          This folder belongs to a game: “{folder.game}”. The repository here and on the game’s page
          is the same.
        </p>
      )}
      <GitHubContent
        appId={folder.id}
        appName={folder.game ?? project.name}
        description={project.description}
        kind={folder.game ? "game" : "project"}
      />
    </>
  );
}
