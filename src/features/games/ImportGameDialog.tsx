import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { GitHubGame } from "@/bindings";
import { errorMessage } from "@/lib/api";
import { formatBytes } from "@/lib/time";
import { toast } from "@/lib/toast";
import { FolderChoice } from "./FolderChoice";
import { DialogButtons, FIELD, GameDialog, LABEL } from "./GameDialog";
import { useImportGitHubGame, useNewGameFolder, useReadGitHubGame } from "./queries";

/**
 * Games → **Import from GitHub…**: reads a repository, then asks for the title and a folder.
 * The game is linked to its repository, so its GitHub panel can pull and push at once.
 */
export function ImportGameDialog({ onClose }: { onClose: () => void }) {
  const [found, setFound] = useState<GitHubGame | null>(null);
  return (
    <GameDialog title="Import from GitHub" onClose={onClose}>
      {found ? (
        <Place found={found} onBack={() => setFound(null)} onClose={onClose} />
      ) : (
        <Read onFound={setFound} onClose={onClose} />
      )}
    </GameDialog>
  );
}

function Read({ onFound, onClose }: { onFound: (g: GitHubGame) => void; onClose: () => void }) {
  const [repo, setRepo] = useState("");
  const read = useReadGitHubGame();
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        read.mutate(repo, { onSuccess: onFound });
      }}
    >
      <label className={LABEL}>
        Repository
        <input
          autoFocus
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
          placeholder="owner/name, owner/name@branch or a GitHub address"
          spellCheck={false}
          className={FIELD}
        />
      </label>
      <p className="text-sm text-fg-subtle">
        Public repositories need no sign-in; private ones are read with your GitHub account
        (Settings → Accounts → GitHub).
      </p>
      {read.error && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(read.error)}
        </p>
      )}
      {read.isPending && <Working text="Reading the repository…" />}
      <DialogButtons submit="Next" disabled={!repo.trim() || read.isPending} onClose={onClose} />
    </form>
  );
}

function Place({
  found,
  onBack,
  onClose,
}: {
  found: GitHubGame;
  onBack: () => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const bring = useImportGitHubGame();
  const [title, setTitle] = useState(found.title);
  const [entry, setEntry] = useState(found.entry ?? "");
  const at = useNewGameFolder(title);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!at.ready || at.place === null) return;
        bring.mutate(
          { token: found.token, title, entry, place: at.place },
          {
            onSuccess: (g) => {
              onClose();
              toast(`“${g.title}” is on the shelf.`);
              navigate(`/studio/games/${g.id}`);
            },
          },
        );
      }}
    >
      <div className="flex items-start justify-between gap-3 text-base">
        <p className="min-w-0 break-words text-fg-muted">
          <span className="font-medium text-fg">{found.repo}</span> · {found.branch} · {found.files}{" "}
          {found.files === 1 ? "file" : "files"}, {formatBytes(found.bytes)}
        </p>
        <button
          type="button"
          onClick={onBack}
          disabled={bring.isPending}
          className="shrink-0 text-sm text-accent hover:underline disabled:opacity-40"
        >
          Change
        </button>
      </div>
      <label className={LABEL}>
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} className={FIELD} />
      </label>
      {found.entry === null && (
        <label className={LABEL}>
          The page that starts the game
          <select value={entry} onChange={(e) => setEntry(e.target.value)} className={FIELD}>
            <option value="" disabled>
              Choose a page…
            </option>
            {found.pages.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
      )}
      <FolderChoice at={at} />
      {found.skipped.length > 0 && (
        <section aria-label="Not imported" className="text-sm text-fg-subtle">
          <h3>Not imported</h3>
          <ul className="mt-1 max-h-24 overflow-y-auto font-mono text-xs">
            {found.skipped.map((f) => (
              <li key={f} className="break-all">
                {f}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="text-sm text-fg-subtle">
        The game gets a project of its own, whose chats can read and change its folder. A game is a
        program: import only what you trust.
      </p>
      {bring.error && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(bring.error)}
        </p>
      )}
      {bring.isPending && <Working text="Downloading the game…" />}
      <DialogButtons
        submit="Import game"
        disabled={!at.ready || !entry || bring.isPending}
        onClose={onClose}
      />
    </form>
  );
}

function Working({ text }: { text: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-fg-muted">
      <LoaderCircle className="size-4 animate-spin" /> {text}
    </p>
  );
}
