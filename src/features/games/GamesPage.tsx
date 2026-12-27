import {
  Ellipsis,
  FolderClosed,
  FolderOpen,
  Gamepad2,
  GitBranch,
  Pencil,
  Play,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Game, GameFolderInfo } from "@/bindings";
import { InlineRename } from "@/components/InlineRename";
import { PrimaryButton } from "@/components/PageHeader";
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from "@/components/ui/Menu";
import { StudioShell } from "@/features/studio/StudioShell";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { toast } from "@/lib/toast";
import { AddGameDialog } from "./AddGameDialog";
import { ImportGameDialog } from "./ImportGameDialog";
import { NewGameDialog } from "./NewGameDialog";
import {
  useGamePicture,
  useGames,
  useOpenGameFolder,
  usePickGameFolder,
  useRenameGame,
} from "./queries";
import { RemoveGameDialog } from "./RemoveGameDialog";

const failed = (e: unknown) => toast(errorMessage(e), "error");

const secondary =
  "inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3.5 text-base text-fg hover:bg-hover disabled:opacity-40 [&_svg]:size-4";

/** Creative Studio → Games: the shelf (`/studio/games`, Phase 50). */
export function GamesPage() {
  const { data: games, error, isPending } = useGames();
  const pick = usePickGameFolder();
  const [found, setFound] = useState<GameFolderInfo | null>(null);
  const [importing, setImporting] = useState(false);
  const [making, setMaking] = useState(false);
  const [removing, setRemoving] = useState<Game | null>(null);

  const add = () =>
    pick.mutate(undefined, {
      onSuccess: (info) => {
        if (!info) return;
        if (info.existing) {
          const there = games?.find((g) => g.id === info.existing);
          toast(`This folder is already on the shelf as “${there?.title ?? info.title}”.`);
          return;
        }
        setFound(info);
      },
      onError: failed,
    });

  const button = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <button type="button" onClick={() => setImporting(true)} className={secondary}>
        <GitBranch />
        Import from GitHub…
      </button>
      <button type="button" onClick={add} disabled={pick.isPending} className={secondary}>
        <FolderOpen />
        Add existing game…
      </button>
      <PrimaryButton onClick={() => setMaking(true)}>
        <Plus />
        New game
      </PrimaryButton>
    </div>
  );
  return (
    <StudioShell tab="games" action={button}>
      {error && <p className="text-danger">{errorMessage(error)}</p>}
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(games ?? []).map((g) => (
          <li key={g.id}>
            <GameCard game={g} onRemove={() => setRemoving(g)} />
          </li>
        ))}
      </ul>
      {!isPending && games?.length === 0 && (
        <div className="rounded-xl border border-dashed border-line-strong p-8 text-center">
          <Gamepad2 className="mx-auto mb-2 size-6 text-fg-subtle" />
          <p className="text-md text-fg">No games on the shelf</p>
          <p className="mt-1 text-base text-fg-muted">
            Make a new one and build it with AI while you play, add a folder with a web game (its
            index.html), or import one from GitHub. An added folder stays where it is, and adding it
            changes nothing in it.
          </p>
        </div>
      )}
      {importing && <ImportGameDialog onClose={() => setImporting(false)} />}
      <NewGameDialog open={making} onClose={() => setMaking(false)} />
      <AddGameDialog info={found} onClose={() => setFound(null)} />
      <RemoveGameDialog game={removing} onClose={() => setRemoving(null)} />
    </StudioShell>
  );
}

function GameCard({ game, onRemove }: { game: Game; onRemove: () => void }) {
  const navigate = useNavigate();
  const rename = useRenameGame();
  const openFolder = useOpenGameFolder();
  const { data: picture } = useGamePicture(game);
  const [renaming, setRenaming] = useState(false);
  const renameRequested = useRef(false);
  const play = `/studio/games/${game.id}`;
  const problem =
    game.problem === "folderMissing"
      ? "The folder is gone. Was it moved or renamed?"
      : game.problem === "pageMissing"
        ? `The page ${game.entry} is gone from the folder.`
        : null;

  const cover = (
    <span className="flex aspect-video w-full items-center justify-center overflow-hidden bg-sunken">
      {picture ? (
        <img
          src={picture}
          alt=""
          className={cn("h-full w-full object-cover", problem && "opacity-40 grayscale")}
        />
      ) : (
        <Gamepad2 className="size-10 text-fg-subtle" />
      )}
    </span>
  );
  return (
    <article
      aria-label={game.title}
      className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-raised shadow-sm"
    >
      {problem ? (
        cover
      ) : (
        <Link to={play} tabIndex={-1} aria-hidden="true">
          {cover}
        </Link>
      )}
      <div className="flex flex-1 flex-col gap-1 p-4">
        <div className="flex items-center gap-2">
          {renaming ? (
            <InlineRename
              value={game.title}
              label="Game title"
              className="h-8 min-w-0 flex-1"
              onCommit={(title) => {
                setRenaming(false);
                rename.mutate({ id: game.id, title }, { onError: failed });
              }}
              onCancel={() => setRenaming(false)}
            />
          ) : (
            <h2 className="min-w-0 flex-1 truncate text-md font-medium text-fg">{game.title}</h2>
          )}
          <MenuRoot>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={`Options for ${game.title}`}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg"
              >
                <Ellipsis className="size-4" />
              </button>
            </MenuTrigger>
            <MenuContent
              align="end"
              onCloseAutoFocus={(e) => {
                // Only now can the rename field take the focus: an open menu keeps it.
                if (!renameRequested.current) return;
                renameRequested.current = false;
                e.preventDefault();
                setRenaming(true);
              }}
            >
              <MenuItem onSelect={() => navigate(`/project/${game.projectId}`)}>
                <FolderClosed /> Open project
              </MenuItem>
              <MenuItem
                disabled={game.problem === "folderMissing"}
                onSelect={() => openFolder.mutate(game.id, { onError: failed })}
              >
                <FolderOpen /> Open folder
              </MenuItem>
              <MenuItem
                onSelect={() => {
                  renameRequested.current = true;
                }}
              >
                <Pencil /> Rename
              </MenuItem>
              <MenuSeparator />
              <MenuItem onSelect={onRemove}>
                <Trash2 /> Remove from the shelf…
              </MenuItem>
            </MenuContent>
          </MenuRoot>
        </div>
        {problem && (
          <p className="flex items-start gap-1.5 text-sm text-danger">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" /> {problem}
          </p>
        )}
        <p className="truncate text-sm text-fg-subtle" title={game.folder}>
          {game.folder}
        </p>
        <div className="mt-auto flex items-end justify-between gap-3 pt-2">
          <p className="min-w-0 truncate text-sm text-fg-subtle">
            <Link to={`/project/${game.projectId}`} className="hover:text-fg hover:underline">
              {game.projectName}
            </Link>
            {" · "}
            {game.lastPlayedAt === null
              ? "Not played yet"
              : `Played ${formatRelative(game.lastPlayedAt)}`}
          </p>
          <button
            type="button"
            disabled={problem !== null}
            aria-label={`Play ${game.title}`}
            onClick={() => navigate(play)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-fg px-3 text-sm font-medium text-app hover:opacity-90 disabled:opacity-40"
          >
            <Play className="size-3.5 fill-current" /> Play
          </button>
        </div>
      </div>
    </article>
  );
}
