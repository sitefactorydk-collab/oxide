import { ChevronDown } from "lucide-react";
import { useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRoot,
  MenuTrigger,
} from "@/components/ui/Menu";
import { cn } from "@/lib/cn";
import { ToolbarSlot } from "./hooks";

export function Toolbar({ children }: { children: ReactNode }) {
  const slot = useContext(ToolbarSlot);
  return slot ? createPortal(children, slot) : null;
}

/** A quiet dropdown: `label` names it, and it shows the choice once one is made. */
export function FilterMenu<V extends string>({
  label,
  value,
  options,
  onChange,
  showsLabelFor,
}: {
  label: string;
  value: V;
  options: ReadonlyArray<readonly [V, string]>;
  onChange: (v: V) => void;
  /** For this value the button says `label` instead of the choice. */
  showsLabelFor?: V;
}) {
  const current = options.find(([v]) => v === value)?.[1] ?? "";
  return (
    <MenuRoot>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={`${label}: ${current}`}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-base text-fg hover:bg-hover data-[state=open]:bg-hover"
        >
          {value === showsLabelFor ? label : current}
          <ChevronDown className="size-3.5 text-fg-muted" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="min-w-[180px]">
        <MenuRadioGroup value={value} onValueChange={(v) => onChange(v as V)}>
          {options.map(([v, text]) => (
            <MenuRadioItem key={v} value={v}>
              {text}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </MenuRoot>
  );
}

const primary =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-fg px-2.5 text-base text-app transition-opacity hover:opacity-90";

export function NewButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn(primary, "px-4")}>
      New
    </button>
  );
}

/** The black "New" button with a menu. */
export function NewMenu({ children }: { children: ReactNode }) {
  return (
    <MenuRoot>
      <MenuTrigger asChild>
        <button type="button" className={primary}>
          New
          <ChevronDown className="size-3.5" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="min-w-[200px]">
        {children}
      </MenuContent>
    </MenuRoot>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-14 text-center text-fg-muted">{children}</p>;
}
