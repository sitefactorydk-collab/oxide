import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { commands } from "@/bindings";
import { baseName, readBase64 } from "@/features/attachments/useAttachments";
import { pickFolder } from "@/features/workspace/queries";
import { errorMessage, unwrap } from "@/lib/api";
import { inTauri } from "@/lib/platform";
import { toast } from "@/lib/toast";
import { AddTextDialog } from "./ProjectDialogs";
import { useAddProjectFiles, useAddProjectFolder, type AddFilesResult } from "./queries";
import { UploadFolderDialog } from "./UploadFolderDialog";

/** Types the picker offers in a browser (the native picker has its own filter). */
const ACCEPT =
  ".pdf,.txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.toml,.xml,.html,.css,.js,.ts,.tsx,.jsx,.py,.rs,.go,.java,.c,.cpp,.h,.cs,.rb,.php,.sh,.ps1,.sql,.log";

function reportAdded(r: AddFilesResult) {
  if (r.added.length) {
    toast(
      r.added.length === 1
        ? `Added ${r.added[0]?.name ?? "the file"}`
        : `Added ${r.added.length} files`,
    );
  }
  for (const f of r.failed) toast(f.error, "error");
}

export interface ContextAdd {
  upload: () => void;
  uploadFolder: () => void;
  writeText: () => void;
  /** Missing in a template: a linked folder belongs to one project. */
  linkFolder?: () => void;
  /** Dropped paths: files are added, a folder is shown first. */
  addPaths: (paths: string[]) => void;
  addFiles: (files: File[]) => void;
  /** Files are being read and stored. */
  adding: boolean;
  /** The file input and the text dialog; the owner renders them once. */
  parts: ReactNode;
}

/** The ways to add context, shared by the page's row and its window (`stacked`: it's open). */
export function useContextAdd(projectId: string, stacked: boolean, canLink = true): ContextAdd {
  const { mutate, isPending } = useAddProjectFiles(projectId);
  const link = useAddProjectFolder(projectId);
  const [writing, setWriting] = useState(false);
  // Folders to look at before they are added, one after another.
  const [folders, setFolders] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const addFilePaths = useCallback(
    (paths: string[]) =>
      mutate(
        paths.map((path) => ({
          name: baseName(path),
          source: () => Promise.resolve({ kind: "path" as const, path }),
        })),
        { onSuccess: reportAdded },
      ),
    [mutate],
  );
  const drops = useMemo(
    () => ({
      addPaths: (paths: string[]) => {
        unwrap(commands.sortDroppedPaths(paths))
          .then((sorted) => {
            if (sorted.files.length > 0) addFilePaths(sorted.files);
            setFolders((waiting) => [...waiting, ...sorted.folders]);
          })
          .catch((e: unknown) => toast(errorMessage(e), "error"));
      },
      addFiles: (files: File[]) =>
        mutate(
          files.map((file) => ({
            name: file.name,
            source: async () => ({
              kind: "bytes" as const,
              name: file.name,
              data: await readBase64(file),
            }),
          })),
          { onSuccess: reportAdded },
        ),
    }),
    [mutate, addFilePaths],
  );

  const upload = () => {
    if (!inTauri) {
      inputRef.current?.click();
      return;
    }
    void commands
      .pickFiles()
      .then((res) => {
        if (res.status === "error") toast(res.error.message, "error");
        else if (res.data.length > 0) addFilePaths(res.data);
      })
      .catch((e: unknown) => toast(errorMessage(e), "error"));
  };

  const uploadFolder = async () => {
    try {
      const path = await pickFolder();
      if (path) setFolders((waiting) => [...waiting, path]);
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const linkFolder = async () => {
    try {
      const path = await pickFolder();
      if (path) await link.mutateAsync(path);
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  return {
    ...drops,
    upload,
    uploadFolder: () => void uploadFolder(),
    writeText: () => setWriting(true),
    linkFolder: canLink ? () => void linkFolder() : undefined,
    adding: isPending,
    parts: (
      <>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT}
          aria-label="Upload files to Context"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length > 0) drops.addFiles(files);
          }}
        />
        <AddTextDialog
          projectId={projectId}
          open={writing}
          onOpenChange={setWriting}
          stacked={stacked}
        />
        <UploadFolderDialog
          projectId={projectId}
          path={folders[0] ?? null}
          onClose={() => setFolders((waiting) => waiting.slice(1))}
          stacked={stacked}
        />
      </>
    ),
  };
}
