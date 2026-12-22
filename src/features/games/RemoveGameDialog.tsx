import { AlertDialog } from "radix-ui";
import type { Game } from "@/bindings";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";
import { useRemoveGame } from "./queries";

/** Asks before a game leaves the shelf, and says that no files go. */
export function RemoveGameDialog({ game, onClose }: { game: Game | null; onClose: () => void }) {
  const remove = useRemoveGame();
  return (
    <AlertDialog.Root open={game !== null} onOpenChange={(o) => !o && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <AlertDialog.Content className="ox-pop fixed left-1/2 top-1/2 z-50 w-[min(460px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-line bg-app p-6 shadow-lg outline-none">
          <AlertDialog.Title className="font-serif text-xl font-normal text-fg">
            Remove “{game?.title}” from the shelf?
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-3 text-base text-fg-muted">
            No files are deleted: the game stays in{" "}
            <span className="break-all">{game?.folder}</span>, and its project and chats stay too.
            You can add it again at any time. Its checkpoints, which Oxide keeps, are deleted.
          </AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel className="h-9 rounded-lg px-3.5 text-base text-fg-muted hover:bg-hover">
              Cancel
            </AlertDialog.Cancel>
            <AlertDialog.Action
              className="h-9 rounded-lg bg-fg px-3.5 text-base font-medium text-app hover:opacity-90"
              onClick={() =>
                game && remove.mutate(game.id, { onError: (e) => toast(errorMessage(e), "error") })
              }
            >
              Remove from the shelf
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
