import { ArrowDown, Check, ChevronRight, CircleHelp } from "lucide-react";
import {
  useEffect,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { IconButton } from "@/components/ui/IconButton";
import { Switch } from "@/features/mcp/ui";
import { cn } from "@/lib/cn";
import { fieldBase, settingsColumnClass } from "./classes";

/**
 * The pieces every Settings page is built from (Phase 32b): a page (title, blurb, jump row),
 * groups under small headings with rows separated by thin lines, a row per setting (name and
 * one sentence on the left, the control on the right), full-width blocks for lists and cards,
 * and the controls the rows use. Colours, radii and type come from the tokens only.
 */

export { Switch };

/** A page: its title, one line under it, and (for pages with several parts) the jump row. */
export function SettingsPage({
  title,
  blurb,
  help,
  jump,
  children,
}: {
  title: string;
  blurb: ReactNode;
  /** Opens the page's topic in the User guide. */
  help?: { label: string; onOpen: () => void };
  jump?: JumpRowProps;
  children: ReactNode;
}) {
  return (
    <div className={settingsColumnClass}>
      <div className="mb-1 flex items-center gap-1.5">
        <h2 className="font-serif text-2xl font-normal text-fg">{title}</h2>
        {help && (
          <IconButton size="sm" label={help.label} onClick={help.onOpen}>
            <CircleHelp className="size-4" />
          </IconButton>
        )}
      </div>
      <p className="mb-8 text-md text-fg-muted">{blurb}</p>
      {jump && <JumpRow {...jump} />}
      {children}
    </div>
  );
}

interface JumpRowProps {
  label: string;
  items: Array<{ id: string; label: string }>;
  /** The part the page was opened at (its chip is marked). */
  current?: string;
  onJump: (id: string) => void;
}

/** "On this page": a chip per part that scrolls to it. */
function JumpRow({ label, items, current, onJump }: JumpRowProps) {
  return (
    <nav aria-label={label} className="-mt-3 mb-10 flex flex-wrap gap-2">
      {items.map((p) => {
        const here = p.id === current;
        return (
          <button
            key={p.id}
            type="button"
            aria-current={here ? "location" : undefined}
            onClick={() => onJump(p.id)}
            className={cn(
              "group inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors",
              here
                ? "border-line-strong bg-active text-fg"
                : "border-line bg-raised text-fg-muted hover:border-line-strong hover:bg-hover hover:text-fg",
            )}
          >
            {p.label}
            <ArrowDown
              aria-hidden
              className={cn(
                "size-3.5 transition-transform group-hover:translate-y-px",
                here ? "text-fg-muted" : "text-fg-subtle group-hover:text-fg-muted",
              )}
            />
          </button>
        );
      })}
    </nav>
  );
}

/** A short paragraph at the top of a part: what it is for. */
export function SettingsIntro({ children }: { children: ReactNode }) {
  return <p className="mb-6 text-base text-fg-muted">{children}</p>;
}

/**
 * Rows under a small heading, separated by thin lines. A titled group is a named region
 * (`label` overrides the name when the heading says something else).
 */
export function SettingsGroup({
  title,
  label,
  description,
  action,
  danger,
  children,
}: {
  title?: string;
  label?: string;
  description?: ReactNode;
  /** A small button beside the heading (Refresh, Delete all). */
  action?: ReactNode;
  /** The Danger zone: the heading in the danger colour, the rows in a bordered box. */
  danger?: boolean;
  children: ReactNode;
}) {
  const name = label ?? title;
  return (
    <section aria-label={name} className="mb-8 last:mb-0">
      {(title || action) && (
        <div className="mb-1 flex min-h-7 items-center justify-between gap-4">
          {title && (
            <h4 className={cn("text-sm font-medium", danger ? "text-danger" : "text-fg-muted")}>
              {title}
            </h4>
          )}
          {action && <div className="ml-auto flex items-center gap-2">{action}</div>}
        </div>
      )}
      {description && <p className="mb-1 text-sm text-fg-subtle">{description}</p>}
      <div
        className={cn(
          "flex flex-col divide-y divide-line",
          danger ? "rounded-xl border border-line px-4" : "border-t border-line",
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** The Danger zone at the bottom of a page (Delete all data, Reset Python). */
export function DangerZone({ children }: { children: ReactNode }) {
  return (
    <div className="mt-12">
      <SettingsGroup title="Danger zone" danger>
        {children}
      </SettingsGroup>
    </div>
  );
}

/**
 * One setting: its name and one sentence on the left, the control on the right. `more` is a
 * longer explanation behind a "More" disclosure; `children` show under the row (a detail that
 * belongs to it, like the shortcut under Quick entry).
 */
export function SettingRow({
  label,
  description,
  more,
  control,
  children,
  id,
  highlighted,
  disabled,
}: {
  label: ReactNode;
  description?: ReactNode;
  more?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
  /** `part-<id>` when the row is a whole part (General, Appearance). */
  id?: string;
  /** Briefly highlighted when Settings opened at it. */
  highlighted?: boolean;
  disabled?: boolean;
}) {
  return (
    <div id={id} data-flash={highlighted ? "" : undefined} className="relative scroll-mt-4 py-3.5">
      {/* The highlight sits behind the row, a little wider, so dividers stay aligned. */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-1 -inset-x-2 rounded-md bg-accent-soft transition-opacity duration-500",
          highlighted ? "opacity-100" : "opacity-0",
        )}
      />
      <div className="relative flex items-center justify-between gap-6">
        <div className={cn("min-w-0 flex-1", disabled && "opacity-50")}>
          <div className="text-md text-fg">{label}</div>
          {description && <div className="mt-0.5 text-sm text-fg-subtle">{description}</div>}
          {more && <More>{more}</More>}
        </div>
        {control && <div className="flex shrink-0 items-center gap-2">{control}</div>}
      </div>
      {children && <div className="relative mt-3">{children}</div>}
    </div>
  );
}

/** A longer explanation, closed until asked for. */
export function More({ children }: { children: ReactNode }) {
  return (
    <details className="group mt-1">
      <summary className="inline-flex cursor-pointer list-none items-center gap-0.5 rounded text-sm text-fg-subtle hover:text-fg-muted [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />
        More
      </summary>
      <div className="mt-1 text-sm text-fg-subtle">{children}</div>
    </details>
  );
}

/**
 * Something wider than a row inside a group: a list, a card, an editor, a chart. `label` and
 * `action` give it a small header line like a row's.
 */
export function SettingBlock({
  label,
  description,
  action,
  children,
}: {
  label?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="py-4">
      {(label || action) && (
        <div className="mb-1 flex min-h-7 items-center justify-between gap-4">
          {label && <div className="text-md text-fg">{label}</div>}
          {action && <div className="ml-auto flex items-center gap-2">{action}</div>}
        </div>
      )}
      {description && <div className="mb-3 text-sm text-fg-subtle">{description}</div>}
      {children}
    </div>
  );
}

// ── Controls ────────────────────────────────────────────────────────────────────────────

/** A native select in the settings' look (native, so keyboard and screen readers just work). */
export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(fieldBase, "w-64", className)} />;
}

/** A short text input in the settings' look. */
export function TextInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(fieldBase, "w-64 px-3", className)} />;
}

/** A small bordered button for rows and blocks. */
export function RowButton({
  children,
  onClick,
  disabled,
  danger,
  primary,
  label,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  primary?: boolean;
  label?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors disabled:opacity-50 [&_svg]:size-4",
        primary
          ? "bg-fg font-medium text-app hover:opacity-90"
          : danger
            ? "border border-line text-danger hover:bg-danger-soft"
            : "border border-line text-fg hover:bg-hover",
      )}
    >
      {children}
    </button>
  );
}

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
}

/**
 * Two to four choices side by side in one track (a radio group; arrow keys move). With
 * `iconOnly` the buttons show their icons and the label is the name and tooltip.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  iconOnly,
}: {
  label: string;
  value: T;
  options: Array<SegmentOption<T>>;
  onChange: (value: T) => void;
  iconOnly?: boolean;
}) {
  const index = options.findIndex((o) => o.id === value);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = options[(Math.max(index, 0) + step + options.length) % options.length];
    if (!next) return;
    onChange(next.id);
    const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]");
    buttons[options.indexOf(next)]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-sunken p-0.5"
    >
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={o.label}
            title={iconOnly ? o.label : undefined}
            tabIndex={on || (index < 0 && o === options[0]) ? 0 : -1}
            onClick={() => onChange(o.id)}
            className={cn(
              "inline-flex h-7 items-center justify-center gap-1.5 rounded-md text-sm transition-colors [&_svg]:size-4",
              iconOnly ? "w-9" : "px-3",
              on ? "bg-raised text-fg shadow-sm" : "text-fg-muted hover:bg-hover hover:text-fg",
            )}
          >
            {o.icon}
            {!iconOnly && o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Choices with a sentence each, one row per choice (a radio group). */
export function RadioRows<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ id: T; label: string; hint?: ReactNode }>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col divide-y divide-line">
      {options.map((o) => (
        <label key={o.id} className="flex cursor-pointer items-start gap-3 py-3">
          <input
            type="radio"
            checked={value === o.id}
            onChange={() => onChange(o.id)}
            aria-label={o.label}
            className="mt-1 shrink-0 accent-[var(--ox-accent)]"
          />
          <span className="min-w-0">
            <span className="block text-md text-fg">{o.label}</span>
            {o.hint && <span className="mt-0.5 block text-sm text-fg-subtle">{o.hint}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}

// ── Rows for common kinds of setting ─────────────────────────────────────────────────────

/** An on/off setting: a row with a switch (the switch is named by the row's label). */
export function Toggle({
  label,
  hint,
  more,
  checked,
  onChange,
  disabled,
  children,
}: {
  label: string;
  hint?: ReactNode;
  more?: ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <SettingRow
      label={label}
      description={hint}
      more={more}
      control={<Switch label={label} checked={checked} onChange={onChange} disabled={disabled} />}
    >
      {children}
    </SettingRow>
  );
}

/**
 * A number setting that saves on Enter, when the field loses focus, or with its Save button,
 * which appears (with an "Unsaved change" note) as soon as the value is edited. Values are
 * rounded and kept within `min`–`max`.
 */
export function NumberSetting({
  label,
  hint,
  more,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  hint: ReactNode;
  more?: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const dirty = text !== String(value);
  const commit = () => {
    const n = Math.round(Number(text));
    const next = text.trim() !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : value;
    setText(String(next));
    if (next !== value) onChange(next);
  };
  return (
    <SettingRow
      label={label}
      description={hint}
      more={more}
      control={
        <input
          type="number"
          inputMode="numeric"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setText(String(value));
          }}
          className={cn(fieldBase, "w-28 px-3 text-right tabular-nums")}
        />
      }
    >
      {dirty && (
        <div className="flex items-center justify-end gap-2">
          <span className="text-sm text-fg-subtle">Unsaved change · Enter saves, Esc undoes</span>
          <RowButton primary onClick={commit}>
            <Check />
            Save
          </RowButton>
        </div>
      )}
    </SettingRow>
  );
}

/** A text setting that saves when it loses focus or on Enter (Esc undoes). */
export function TextSetting({
  label,
  hint,
  value,
  onSave,
  mono,
  wide,
}: {
  label: string;
  hint?: ReactNode;
  value: string;
  onSave: (v: string) => void;
  mono?: boolean;
  wide?: boolean;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    const v = text.trim();
    if (v && v !== value) onSave(v);
    else setText(value);
  };
  return (
    <SettingRow
      label={label}
      description={hint}
      control={
        <input
          aria-label={label}
          value={text}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setText(value);
          }}
          className={cn(fieldBase, "px-3", wide ? "w-72" : "w-56", mono && "font-mono text-sm")}
        />
      }
    />
  );
}

/** A status card inside a block: icon + title line, then whatever follows. */
export function StatusCard({
  label,
  failed,
  highlighted,
  children,
}: {
  label: string;
  failed?: boolean;
  /** The accent border (something is running now). */
  highlighted?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        "flex flex-col gap-2 rounded-xl border p-4",
        failed
          ? "border-danger bg-danger-soft"
          : highlighted
            ? "border-accent bg-raised"
            : "border-line bg-raised",
      )}
    >
      {children}
    </section>
  );
}
