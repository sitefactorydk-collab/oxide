import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import {
  commands,
  type FolderFile,
  type FolderScan,
  type KnowledgeChange,
  type LeftOutReason,
} from "@/bindings";
import { errorMessage, unwrap } from "@/lib/api";
import { toast } from "@/lib/toast";
import { FileTree } from "./FileTree";
import { count, formatSize, formatTokens } from "./knowledge";
import { DialogButtons, Modal } from "./ProjectDialogs";
import { projectKeys, useProjectKnowledge } from "./queries";

/** Most files in one project (`MAX_PROJECT_FILES` in the store). */
export const MAX_PROJECT_FILES = 500;

const LEFT_OUT: Record<LeftOutReason, (n: number) => string> = {
  folders: (n) => `${count(n, "folder")} with tool files or hidden`,
  hidden: (n) => count(n, "hidden file"),
  noText: (n) => `${count(n, "file")} without text`,
  generated: (n) => `${count(n, "file")} written by tools`,
  keys: (n) => `${count(n, "file")} that may hold keys`,
  tooLarge: (n) => `${count(n, "file")} that ${n === 1 ? "is" : "are"} too large`,
  links: (n) => count(n, "link"),
  unreadable: (n) => `${count(n, "item")} that can’t be read`,
};

const isPdf = (f: FolderFile) => /\.pdf$/i.test(f.path);

/** "about 12k tokens", from the size on the disk; a PDF's text is known once it is read. */
function estimate(files: FolderFile[]): string {
  const pdfs = files.filter(isPdf).length;
  const bytes = files.reduce((n, f) => (isPdf(f) ? n : n + f.size), 0);
  return [
    count(files.length, "file"),
    bytes > 0 && `about ${formatTokens(Math.ceil(bytes / 4))} tokens`,
    pdfs > 0 && `${count(pdfs, "PDF")} not counted`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Shows what a folder holds, lets the user choose, and copies the files into the project. */
export function UploadFolderDialog({
  projectId,
  path,
  onClose,
  stacked,
}: {
  projectId: string;
  /** The folder; `null`: closed. */
  path: string | null;
  onClose: () => void;
  stacked?: boolean;
}) {
  // The Stop button and closing the dialog end the copying after the file at hand.
  const stop = useRef(false);
  const close = () => {
    stop.current = true;
    onClose();
  };
  return (
    <Modal
      open={path !== null}
      onOpenChange={(open) => !open && close()}
      title="Upload a folder"
      size="window"
      stacked={stacked}
    >
      {path !== null && (
        <Scan key={path} projectId={projectId} path={path} stop={stop} onClose={close} />
      )}
    </Modal>
  );
}

interface FormProps {
  projectId: string;
  stop: { current: boolean };
  onClose: () => void;
}

function Scan({ path, ...form }: FormProps & { path: string }) {
  const scan = useQuery({
    queryKey: [...projectKeys.all, "folder-scan", path],
    queryFn: () => unwrap(commands.scanKnowledgeFolder(path)),
    // Always what is on the disk now.
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (scan.error) {
    return (
      <p role="alert" className="text-md text-danger">
        {errorMessage(scan.error)}
      </p>
    );
  }
  if (!scan.data) return <p className="text-md text-fg-muted">Looking through the folder…</p>;
  return <UploadForm {...form} scan={scan.data} />;
}

function UploadForm({ projectId, scan, stop, onClose }: FormProps & { scan: FolderScan }) {
  const qc = useQueryClient();
  const knowledge = useProjectKnowledge(projectId);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(scan.files.map((f) => f.path)),
  );
  const [done, setDone] = useState(0);
  const files = useMemo(
    () => scan.files.map((f) => ({ path: `${scan.name}/${f.path}`, note: formatSize(f.size) })),
    [scan],
  );
  const shown = useMemo(
    () => new Set([...chosen].map((p) => `${scan.name}/${p}`)),
    [chosen, scan.name],
  );
  const picked = scan.files.filter((f) => chosen.has(f.path));

  // Files with the same name are replaced, so they take no more room.
  const known = knowledge.data?.files ?? [];
  const names = new Set(known.filter((f) => f.kind !== "note").map((f) => f.name));
  const again = picked.filter((f) => names.has(`${scan.name}/${f.path}`)).length;
  const room = MAX_PROJECT_FILES - known.length;
  const over = picked.length - again - room;

  const upload = useMutation({
    mutationFn: async () => {
      stop.current = false;
      const result = { added: 0, updated: 0, unchanged: 0, errors: [] as string[] };
      for (const [i, f] of picked.entries()) {
        if (stop.current) break;
        try {
          const r = await unwrap(commands.addFolderFile(projectId, scan.path, f.path));
          const change: KnowledgeChange = r.change;
          result[change] += 1;
        } catch (e) {
          result.errors.push(errorMessage(e));
        }
        setDone(i + 1);
      }
      return result;
    },
    onSuccess: (r) => {
      const said = [
        r.added > 0 && `Added ${count(r.added, "file")}`,
        r.updated > 0 && `Updated ${count(r.updated, "file")}`,
        r.unchanged > 0 && `${count(r.unchanged, "file")} unchanged`,
      ].filter(Boolean);
      if (said.length > 0) toast(said.join(" · "));
      for (const e of r.errors.slice(0, 3)) toast(e, "error");
      if (r.errors.length > 3) toast(`${r.errors.length - 3} more couldn’t be added`, "error");
      // Stopped: the dialog is closed already, and the next folder may be open.
      if (!stop.current) onClose();
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.knowledge(projectId) });
      void qc.invalidateQueries({ queryKey: projectKeys.list() });
    },
  });

  if (scan.files.length === 0) {
    return (
      <div className="flex flex-col gap-3 text-md text-fg-muted">
        <p>“{scan.name}” has no text, code or PDF files to add.</p>
        <LeftOutLine scan={scan} />
      </div>
    );
  }
  return (
    <form
      className="flex min-h-0 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        upload.mutate();
      }}
    >
      <p className="-mt-2 text-md text-fg-muted">
        The text of these files is copied into the project. Nothing changes on your disk, and later
        changes there come along when you upload the folder again.
      </p>
      <div className="min-h-32 flex-1 overflow-y-auto rounded-xl border border-line p-1.5">
        <FileTree
          label="Files to upload"
          files={files}
          chosen={shown}
          disabled={upload.isPending}
          onChange={(next) =>
            setChosen(new Set([...next].map((p) => p.slice(scan.name.length + 1))))
          }
        />
      </div>
      <div className="flex flex-col gap-1.5 text-base text-fg-muted">
        <p role="status">
          {upload.isPending
            ? `Adding ${Math.min(done + 1, picked.length)} of ${picked.length}…`
            : [
                estimate(picked),
                again > 0 && `${count(again, "file")} here already, updated if changed`,
              ]
                .filter(Boolean)
                .join(" · ")}
        </p>
        {over > 0 && (
          <p role="alert" className="text-danger">
            A project holds {MAX_PROJECT_FILES} files, and this has room for {Math.max(0, room)}{" "}
            more. Untick at least {over}.
          </p>
        )}
        <LeftOutLine scan={scan} />
      </div>
      <DialogButtons
        onCancel={onClose}
        cancelLabel={upload.isPending ? "Stop" : "Cancel"}
        submitLabel="Upload"
        disabled={picked.length === 0 || over > 0 || upload.isPending || !knowledge.data}
      />
    </form>
  );
}

/** "Left out: 2 folders with tool files or hidden (.git, node_modules), 1 file without text (…)" */
function LeftOutLine({ scan }: { scan: FolderScan }) {
  if (scan.leftOut.length === 0) return null;
  return (
    <p className="text-sm text-fg-subtle">
      Left out:{" "}
      {scan.leftOut
        .map((l) => {
          const more = l.count > l.examples.length ? ", …" : "";
          return `${LEFT_OUT[l.reason](l.count)} (${l.examples.join(", ")}${more})`;
        })
        .join(", ")}
      .
    </p>
  );
}
