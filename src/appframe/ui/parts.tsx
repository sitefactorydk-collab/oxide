/**
 * The pieces Utility Apps are built from: buttons, fields, notices, menus and dialogs in
 * Oxide's look. Colours come from the tokens (`bg-app`, `text-fg-muted`, …); sizes are given in
 * pixels, because `text-base` and `rounded-lg` mean Tailwind's own sizes in the app frame.
 */
import { Check, ChevronDown, ChevronRight, CircleAlert, Copy, Info, X } from "lucide-react";
import { Dialog as D, DropdownMenu as M, Switch as S, ToggleGroup as T } from "radix-ui";
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/cn";
import { app, files } from "../sdk";

const focus =
  "outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-1 focus-visible:ring-offset-app";

// ---------------------------------------------------------------- buttons

export type ButtonKind = "primary" | "secondary" | "ghost" | "danger";

const KIND: Record<ButtonKind, string> = {
  primary: "bg-fg font-medium text-app hover:opacity-90 disabled:bg-active disabled:text-fg-muted",
  secondary: "border border-line bg-raised text-fg hover:bg-hover disabled:text-fg-subtle",
  ghost: "text-fg-muted hover:bg-hover hover:text-fg disabled:text-fg-subtle",
  danger: "border border-line text-danger hover:bg-danger-soft disabled:text-fg-subtle",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` is the one main action of a screen. */
  kind?: ButtonKind;
  size?: "sm" | "md";
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { kind = "secondary", size = "md", className, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[8px] whitespace-nowrap transition-colors",
        "disabled:cursor-not-allowed [&_svg]:size-4 [&_svg]:shrink-0",
        size === "sm" ? "h-7 px-2.5 text-[13px]" : "h-9 px-3.5 text-[14px]",
        focus,
        KIND[kind],
        className,
      )}
      {...rest}
    />
  );
});

/** A button with only an icon; `label` is its name and tooltip. */
export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>(function IconButton({ label, className, type = "button", ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] text-fg-muted transition-colors",
        "hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-4",
        focus,
        className,
      )}
      {...rest}
    />
  );
});

/** Copies text and says so for a moment. */
export function CopyButton({
  text,
  label = "Copy",
  iconOnly,
  disabled,
}: {
  text: string | (() => string);
  label?: string;
  iconOnly?: boolean;
  disabled?: boolean;
}) {
  const [copied, setCopied] = useState<boolean | "failed">(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    const say = (how: true | "failed") => {
      setCopied(how);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    };
    void app.copy(typeof text === "function" ? text() : text).then(
      () => say(true),
      () => say("failed"),
    );
  };
  const icon =
    copied === "failed" ? (
      <X className="text-danger" />
    ) : copied ? (
      <Check className="text-success" />
    ) : (
      <Copy />
    );
  const name = copied === "failed" ? "Couldn't copy" : copied ? "Copied" : label;
  return iconOnly ? (
    <IconButton label={name} disabled={disabled} onClick={copy}>
      {icon}
    </IconButton>
  ) : (
    <Button size="sm" disabled={disabled} onClick={copy}>
      {icon}
      {name}
    </Button>
  );
}

// ---------------------------------------------------------------- menus

export interface MenuEntry {
  label: string;
  /** A short hint on the right (a file type, a shortcut). */
  hint?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}

/** A button that opens a menu. */
export function MenuButton({
  label,
  items,
  disabled,
  icon,
}: {
  label: string;
  items: MenuEntry[];
  disabled?: boolean;
  icon?: ReactNode;
}) {
  return (
    <M.Root>
      <M.Trigger asChild>
        <Button size="sm" disabled={disabled}>
          {icon}
          {label}
          <ChevronDown className="text-fg-muted" />
        </Button>
      </M.Trigger>
      <M.Portal>
        <M.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-[200px] rounded-[12px] border border-line bg-raised p-1 text-[14px] text-fg shadow-lg outline-none"
        >
          {items.map((i) => (
            <M.Item
              key={i.label}
              disabled={i.disabled}
              onSelect={i.onSelect}
              className="flex h-8 cursor-default items-center gap-2.5 rounded-[8px] px-2.5 outline-none select-none data-[disabled]:opacity-45 data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:text-fg-muted"
            >
              {i.icon}
              {i.label}
              {i.hint && <span className="ml-auto pl-4 text-[12px] text-fg-muted">{i.hint}</span>}
            </M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

export interface SaveOption {
  /** What it is (“Web page”). */
  label: string;
  /** The file's name with its extension. */
  name: string;
  mediaType?: string;
  data: () => string | Blob | Uint8Array | Promise<string | Blob | Uint8Array>;
}

/** “Save as…”: a menu of file types, or one button when there is only one. */
export function SaveMenu({
  options,
  disabled,
  onError,
}: {
  options: SaveOption[];
  disabled?: boolean;
  onError?: (message: string) => void;
}) {
  const save = async (o: SaveOption) => {
    try {
      await files.save(o.name, await o.data(), { mediaType: o.mediaType });
    } catch (e) {
      onError?.(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <MenuButton
      label="Save as…"
      disabled={disabled}
      items={options.map((o) => ({
        label: o.label,
        hint: `.${o.name.split(".").pop() ?? ""}`,
        onSelect: () => void save(o),
      }))}
    />
  );
}

// ---------------------------------------------------------------- fields

const FieldId = createContext<{ id: string; described?: string; invalid: boolean } | null>(null);

/** A field: its name, its control, and under it a hint or what is wrong. */
export function Field({
  label,
  hint,
  error,
  aside,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  /** Small text or a button at the right of the name (a count, “Clear”). */
  aside?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const note = error || hint;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-5 items-center justify-between gap-3">
        <label htmlFor={id} className="text-[13px] font-medium text-fg">
          {label}
        </label>
        {aside && <span className="text-[12px] text-fg-muted">{aside}</span>}
      </div>
      <FieldId.Provider
        value={{ id, described: note ? `${id}-note` : undefined, invalid: Boolean(error) }}
      >
        {children}
      </FieldId.Provider>
      {note && (
        <p
          id={`${id}-note`}
          role={error ? "alert" : undefined}
          className={cn("text-[12px] leading-snug", error ? "text-danger" : "text-fg-muted")}
        >
          {note}
        </p>
      )}
    </div>
  );
}

function useField(own?: string) {
  const f = useContext(FieldId);
  return {
    id: own ?? f?.id,
    "aria-describedby": f?.described,
    "aria-invalid": f?.invalid || undefined,
  };
}

const control =
  "w-full rounded-[8px] border border-line bg-raised px-3 text-[14px] text-fg placeholder:text-fg-subtle " +
  "outline-none focus:border-accent aria-invalid:border-danger disabled:opacity-60";

export const TextInput = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & {
    /** As high as a small button, for a bar. */
    compact?: boolean;
  }
>(function TextInput({ className, id, compact, ...rest }, ref) {
  return (
    <input
      ref={ref}
      {...useField(id)}
      className={cn(control, compact ? "h-7" : "h-9", className)}
      {...rest}
    />
  );
});

export const TextArea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement> & {
    /** Code: monospaced, no spelling check. */
    code?: boolean;
  }
>(function TextArea({ className, id, code, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      {...useField(id)}
      spellCheck={code ? false : undefined}
      className={cn(
        control,
        "resize-y py-2 leading-relaxed",
        code && "font-[family-name:var(--ox-font-mono)] text-[12px]",
        className,
      )}
      {...rest}
    />
  );
});

export function Select({
  options,
  className,
  id,
  compact,
  ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> & {
  options: Array<string | { value: string; label: string }>;
  /** As high as a small button, for a bar. */
  compact?: boolean;
}) {
  return (
    <span className="relative flex items-center">
      <select
        {...useField(id)}
        className={cn(control, compact ? "h-7" : "h-9", "appearance-none pr-9", className)}
        {...rest}
      >
        {options.map((o) => {
          const v = typeof o === "string" ? { value: o, label: o } : o;
          return (
            <option key={v.value} value={v.value}>
              {v.label}
            </option>
          );
        })}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute right-2.5 size-4 text-fg-muted"
      />
    </span>
  );
}

/** An on/off setting: its name and one line about it, the switch at the right. */
export function Toggle({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className="text-[13px] text-fg">
          {label}
        </label>
        {hint && <p className="text-[12px] leading-snug text-fg-muted">{hint}</p>}
      </div>
      <S.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        className={cn(
          "relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full bg-line-strong transition-colors data-[state=checked]:bg-accent disabled:opacity-50",
          focus,
        )}
      >
        <S.Thumb className="block size-[14px] translate-x-0.5 rounded-full bg-white shadow-sm transition-transform data-[state=checked]:translate-x-4" />
      </S.Root>
    </div>
  );
}

/** A few choices side by side, one of them on. */
export function Segmented<V extends string>({
  label,
  value,
  onChange,
  options,
  disabled,
  fill,
  iconsOnly,
}: {
  /** What is chosen, for screen readers. */
  label: string;
  value: V;
  onChange: (v: V) => void;
  options: Array<{ value: V; label: string; icon?: ReactNode }>;
  disabled?: boolean;
  /** As wide as its place. */
  fill?: boolean;
  /** Shows the icons alone; the labels are their names and tooltips. */
  iconsOnly?: boolean;
}) {
  return (
    <T.Root
      type="single"
      aria-label={label}
      value={value}
      disabled={disabled}
      // Pressing the one that is on would leave none.
      onValueChange={(v) => v && onChange(v as V)}
      className={cn("inline-flex rounded-[8px] bg-sunken p-0.5", fill && "flex w-full")}
    >
      {options.map((o) => (
        <T.Item
          key={o.value}
          value={o.value}
          aria-label={iconsOnly ? o.label : undefined}
          title={iconsOnly ? o.label : undefined}
          className={cn(
            "inline-flex h-7 items-center justify-center gap-1.5 rounded-[6px] px-2.5 text-[13px] text-fg-muted transition-colors hover:text-fg disabled:opacity-50",
            "data-[state=on]:bg-raised data-[state=on]:font-medium data-[state=on]:text-fg data-[state=on]:shadow-sm [&_svg]:size-4",
            fill && "flex-1",
            focus,
          )}
        >
          {o.icon}
          {!iconsOnly && o.label}
        </T.Item>
      ))}
    </T.Root>
  );
}

/** Settings most people leave alone, closed until opened. */
export function Options({
  title = "Options",
  summary,
  defaultOpen = false,
  children,
}: {
  title?: string;
  /** What is chosen, shown while it is closed. */
  summary?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="border-t border-line pt-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex w-full items-center gap-1.5 rounded-[6px] text-left text-[13px] font-medium text-fg",
          focus,
        )}
      >
        <ChevronRight
          aria-hidden
          className={cn("size-4 text-fg-muted transition-transform", open && "rotate-90")}
        />
        {title}
        {!open && summary && (
          <span className="ml-auto truncate pl-3 text-[12px] font-normal text-fg-muted">
            {summary}
          </span>
        )}
      </button>
      <div id={id} hidden={!open} className="mt-3 flex-col gap-4 [&:not([hidden])]:flex">
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- messages

/** A line about something the user should know, with what they can do about it. */
export function Notice({
  kind = "info",
  title,
  children,
  actions,
  onClose,
}: {
  kind?: "info" | "warning" | "error";
  title?: string;
  children?: ReactNode;
  actions?: ReactNode;
  onClose?: () => void;
}) {
  const Icon = kind === "info" ? Info : CircleAlert;
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-[8px] px-3 py-2.5 text-[13px] text-fg",
        kind === "error" ? "bg-danger-soft" : kind === "warning" ? "bg-accent-soft" : "bg-sunken",
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0",
          kind === "error" ? "text-danger" : kind === "warning" ? "text-accent" : "text-fg-muted",
        )}
      />
      <div className="min-w-0 flex-1 break-words">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn(title && "text-fg-muted")}>{children}</div>}
        {actions && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
      </div>
      {onClose && (
        <IconButton label="Dismiss" className="-my-1 -mr-1" onClick={onClose}>
          <X />
        </IconButton>
      )}
    </div>
  );
}

/** What a place shows before there is something in it. */
export function EmptyState({
  icon,
  title,
  children,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-60 flex-col items-center justify-center gap-2 p-8 text-center">
      {icon && <span className="text-fg-subtle [&_svg]:size-7">{icon}</span>}
      <p className="text-[15px] font-medium text-fg">{title}</p>
      {children && (
        <div className="max-w-[360px] text-[13px] leading-relaxed text-fg-muted">{children}</div>
      )}
    </div>
  );
}

/** A bordered group with a small heading. */
export function Panel({
  title,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-[12px] border border-line bg-raised", className)}>
      {(title || actions) && (
        <div className="flex min-h-10 items-center justify-between gap-3 border-b border-line px-3.5 py-1.5">
          <h3 className="min-w-0 truncate text-[13px] font-medium text-fg">{title}</h3>
          {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
        </div>
      )}
      <div className="p-3.5">{children}</div>
    </section>
  );
}

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "good" | "bad";
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-full px-2 text-[12px] whitespace-nowrap",
        tone === "good"
          ? "bg-sunken text-success"
          : tone === "bad"
            ? "bg-danger-soft text-danger"
            : "bg-sunken text-fg-muted",
      )}
    >
      {children}
    </span>
  );
}

/** A dialog over the app. Esc and a click beside it close it. */
export function Dialog({
  title,
  open,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  return (
    <D.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <D.Content
          aria-describedby={undefined}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-48px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[16px] border border-line bg-app text-fg shadow-lg outline-none",
            wide ? "w-[min(720px,calc(100vw-32px))]" : "w-[min(460px,calc(100vw-32px))]",
          )}
        >
          <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
            <D.Title className="text-[16px] font-medium">{title}</D.Title>
            <D.Close asChild>
              <IconButton label="Close">
                <X />
              </IconButton>
            </D.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 text-[14px]">{children}</div>
          {footer && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">
              {footer}
            </div>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
