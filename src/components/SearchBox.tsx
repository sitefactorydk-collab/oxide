import { Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/cn";
import { isMacLike, modKeyLabel } from "@/lib/platform";

/** The search field; Ctrl+F (⌘F) goes to it from anywhere on the page, Esc empties it. */
export function SearchBox({
  label,
  value,
  onChange,
  onEnter,
  className,
}: {
  /** Its name for screen readers. */
  label: string;
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = isMacLike ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f") return;
      // A dialog or menu over the page keeps the keyboard.
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      ref.current?.focus();
      ref.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div
      className={cn(
        "flex h-7 items-center gap-2 rounded-lg bg-sunken pl-2.5 pr-1.5 focus-within:outline-2 focus-within:outline-[var(--ox-focus)]",
        className,
      )}
    >
      <Search aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
      <input
        ref={ref}
        type="search"
        aria-label={label}
        placeholder="Search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onEnter?.();
          if (e.key !== "Escape") return;
          if (value) onChange("");
          else e.currentTarget.blur();
        }}
        className="min-w-0 flex-1 bg-transparent text-base text-fg outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <IconButton
          size="sm"
          label="Clear search"
          className="-mr-1 !size-6"
          onClick={() => {
            onChange("");
            ref.current?.focus();
          }}
        >
          <X className="size-3.5" />
        </IconButton>
      ) : (
        <span aria-hidden className="flex gap-0.5">
          {[modKeyLabel, "F"].map((k) => (
            <kbd
              key={k}
              className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-line px-1 font-sans text-xs text-fg-muted"
            >
              {k}
            </kbd>
          ))}
        </span>
      )}
    </div>
  );
}
