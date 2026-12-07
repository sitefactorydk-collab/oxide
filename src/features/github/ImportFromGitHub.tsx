import { Dialog } from "radix-ui";
import { LoaderCircle, X } from "lucide-react";
import { useState } from "react";
import type { AppImportPreview } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { Button, inputClass } from "@/features/mcp/ui";
import { errorMessage } from "@/lib/api";
import { useGitHubImport } from "./queries";

/**
 * Utility Apps → Import → **Import from GitHub**: reads `owner/repo` (or `@branch`, or a
 * GitHub address), then hands the preview to the import dialog. Public repositories need no
 * sign-in; the installed app is linked to its repository.
 */
export function ImportFromGitHub({
  open,
  onOpenChange,
  onPreview,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPreview: (preview: AppImportPreview) => void;
}) {
  const [repo, setRepo] = useState("");
  const read = useGitHubImport();
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        if (!o) read.reset();
        onOpenChange(o);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className="ox-pop fixed left-1/2 top-1/2 z-50 w-[min(480px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-line bg-app p-6 shadow-lg outline-none"
        >
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="font-serif text-xl font-normal text-fg">
              Import from GitHub
            </Dialog.Title>
            <Dialog.Close asChild>
              <IconButton tooltip={false} size="sm" label="Close">
                <X className="size-4" />
              </IconButton>
            </Dialog.Close>
          </div>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              read.mutate(repo, {
                onSuccess: (p) => {
                  onOpenChange(false);
                  setRepo("");
                  onPreview(p);
                },
              });
            }}
          >
            <label htmlFor="github-import-repo" className="text-sm font-medium text-fg-muted">
              Repository
            </label>
            <input
              id="github-import-repo"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="owner/name, owner/name@branch or a GitHub address"
              spellCheck={false}
              className={inputClass}
            />
            <p className="text-sm text-fg-subtle">
              Public repositories need no sign-in; private ones are read with your GitHub account
              (Settings → Accounts → GitHub). You see what the app holds and asks for before it is
              installed.
            </p>
            {read.error && (
              <p role="alert" className="text-sm text-danger">
                {errorMessage(read.error)}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button primary type="submit" disabled={!repo.trim() || read.isPending}>
                {read.isPending && <LoaderCircle className="animate-spin" />}
                Read
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
