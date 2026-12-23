import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import type { ReactNode } from "react";
import { IconButton } from "@/components/ui/IconButton";

export const FIELD =
  "h-9 w-full rounded-lg border border-line bg-raised px-3 text-md text-fg outline-none transition-colors focus:border-accent";
export const LABEL = "flex flex-col gap-1.5 text-sm font-medium text-fg-muted";

/** A small dialog of the game workspace, with a form in it. */
export function GameDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className="ox-pop fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-48px)] w-[min(480px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-line bg-app p-6 shadow-lg outline-none"
        >
          <div className="mb-5 flex items-center justify-between">
            <Dialog.Title className="font-serif text-xl font-normal text-fg">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton tooltip={false} size="sm" label="Close">
                <X className="size-4" />
              </IconButton>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DialogButtons({
  submit,
  disabled,
  onClose,
}: {
  submit: string;
  disabled: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex justify-end gap-2">
      <button
        type="button"
        onClick={onClose}
        className="h-9 rounded-lg px-3.5 text-base text-fg-muted hover:bg-hover"
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={disabled}
        className="h-9 rounded-lg bg-fg px-3.5 text-base font-medium text-app transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        {submit}
      </button>
    </div>
  );
}
