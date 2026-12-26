import type { LucideIcon } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * One row at the side of a project's page: icon, name, a grey note about what is set, and an
 * action at the right edge. The row opens; the action is a button beside it, not inside it.
 */
export function SideRow({
  icon: Icon,
  name,
  note,
  hint = note,
  error,
  onOpen,
  action,
}: {
  icon: LucideIcon;
  name: string;
  /** What is set, in a few words (empty while loading and when nothing is). */
  note?: string;
  /** The note in full, on hover, when the note itself is shortened. */
  hint?: string;
  /** Loading failed: said in place of the note. */
  error?: string | null;
  onOpen: () => void;
  action: ReactNode;
}) {
  const text = error ?? note;
  return (
    <section
      aria-label={name}
      className="group relative flex h-[53px] items-center justify-end border-t border-line first:border-t-transparent"
    >
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={onOpen}
        className="absolute -inset-x-3 inset-y-0 flex items-center gap-3 rounded-xl pl-3 pr-14 text-left group-hover:bg-hover"
      >
        <Icon aria-hidden className="size-[18px] shrink-0 text-fg-muted" />
        <span className="shrink-0 text-md text-fg">{name}</span>
        {text && (
          <span
            title={error ?? hint}
            className={cn("min-w-0 truncate text-sm", error ? "text-danger" : "text-fg-muted")}
          >
            {text}
          </span>
        )}
      </button>
      {action}
    </section>
  );
}

/** The row's action. Its text ends where the lines between the rows end. */
export const RowAction = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>(function RowAction({ label, className, children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      className={cn(
        "relative -mr-2 inline-flex h-7 min-w-11 items-center justify-center rounded-lg px-2 text-md text-fg hover:bg-hover active:bg-active data-[state=open]:bg-active",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});
