// The main parts of `oxide/ui`, Oxide's UI kit (generated from src/appframe/ui by
// scripts/ui-dts.mjs; run `npm run sdk-types` after changing the kit; don't edit by hand).
import type {
  ButtonHTMLAttributes,
  FC,
  InputHTMLAttributes,
  ReactElement,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";

export interface ToolShellProps {
  /** The heading of the left side (“Page”, “Text”). */
  inputTitle: string;
  /** Beside that heading: usually the `HistoryButton`. */
  inputActions?: ReactNode;
  /** The fields. */
  input: ReactNode;
  run: Run;
  /** The main button (“Generate”). */
  runLabel: string;
  /** Whether it can start now. */
  canRun: boolean;
  onRun: () => void;
  /** Above the result, at the left: usually a `Segmented` of views. */
  resultTabs?: ReactNode;
  /** Above the result, at the right: Copy, Save as… */
  resultActions?: ReactNode;
  /** The result, or an `EmptyState`. */
  children: ReactNode;
  /** The result fills its place and scrolls by itself (code, a preview). */
  fill?: boolean;
  /** The model must see images: says so when it can't. */
  needsVision?: boolean;
  /** Two equal halves (source and translation). */
  halves?: boolean;
  onContinue?: () => void;
}
/**
 * The layout of a tool. It fills the app's place: the fields at the left with the main button
 * always in view under them, the result at the right, a line with the model at the bottom.
 * In a narrow place the result is under the fields. Ctrl+Enter starts it.
 */
export declare function ToolShell(p: ToolShellProps): ReactElement;
/** How the last run ended, when that needs saying, and what to do about it. */
export declare function RunNotice(p: { run: Run; onContinue?: () => void }): ReactElement | null;
export type RunStatus =
  | "idle"
  | "running"
  | "done"
  /** The user stopped it; what had arrived is kept. */
  | "stopped"
  /** The answer stopped at the model's output limit. */
  | "cut"
  | "failed"
  /** The user didn't allow a capability it needs. */
  | "denied";
/** What the work gets. */
export interface RunContext {
  /** Give it to every SDK call, so Stop reaches them. */
  signal: AbortSignal;
  /** Says what is happening now (“Reading the page”). */
  step: (label: string) => void;
  /** A detail beside the step (“1,200 characters”, “3 of 12”). */
  note: (text: string | null) => void;
  /** The model's answer was cut off: the run ends as `cut`. */
  cutOff: () => void;
}
export interface Run {
  status: RunStatus;
  busy: boolean;
  /** The step and its detail while it runs. */
  label: string;
  detail: string | null;
  /** Why it failed. */
  error: string | null;
  /** Seconds it has taken so far, or took. */
  seconds: number;
  start: (work: (c: RunContext) => Promise<void>) => Promise<void>;
  stop: () => void;
  /** Runs the last work once more. */
  again: () => void;
  /** Back to `idle` (hides the message). */
  clear: () => void;
}
export declare function useRun(): Run;
/**
 * The app's inputs, kept between visits. Returns them, a function that changes some of them,
 * and whether the saved ones have been read.
 */
export declare function useDraft<T extends object>(
  initial: T,
  key?: string,
): [T, (patch: Partial<T>) => void, boolean];
export interface HistoryEntry {
  id: string;
  at: number;
  title: string;
  note: string;
}
export interface History<T> {
  entries: HistoryEntry[];
  /** Results are saved (the user can turn it off). */
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  /** Saves a result; its id, or null when it wasn't saved. */
  add: (e: { title: string; note?: string; data: T }) => Promise<string | null>;
  /** Saves a changed result again. */
  update: (id: string, data: T) => void;
  open: (id: string) => Promise<T | undefined>;
  remove: (id: string) => void;
  clear: () => void;
}
/** The app's last results, newest first. `data` must be JSON; keep images small. */
export declare function useHistory<T>(): History<T>;
/** The app's last results: open one, delete one or all, or stop saving them. */
export declare function HistoryButton<T>(p: {
  history: History<T>;
  /** The id of the result on the screen. */
  current?: string | null;
  disabled?: boolean;
  onOpen: (data: T, id: string) => void;
}): ReactElement;
export interface FileDropProps {
  /** What it is for (“Drop a picture of a table”). */
  label: string;
  /** Which files, in words (“PNG, JPEG or WebP, up to 10 MB”). Also said when one doesn't fit. */
  hint: string;
  accept: string[];
  maxMb?: number;
  multiple?: boolean;
  disabled?: boolean;
  /** One line high (when there are files already, or files are the second way in). */
  compact?: boolean;
  icon?: ReactNode;
  onFiles: (files: File[]) => void;
}
/**
 * A box for files. A click picks them; dropping works anywhere on the app, and Ctrl+V pastes a
 * picture or file. Files that don't fit are refused with a reason. One per app at a time.
 */
export declare function FileDrop(p: FileDropProps): ReactElement;
/** Code with colours, line numbers and find. Read only without `onChange`. */
export declare function CodeView(p: {
  /** The file's name: its ending says the language. */
  name: string;
  value: string;
  onChange?: (value: string) => void;
  /** Ctrl+S. */
  onSave?: () => void;
}): ReactElement;
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` is the one main action of a screen. */
  kind?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
}
export declare const Button: FC<ButtonProps>;
/** A button with only an icon; `label` is its name and tooltip. */
export declare const IconButton: FC<
  ButtonHTMLAttributes<HTMLButtonElement> & {
    label: string;
  }
>;
/** Copies text and says so for a moment. */
export declare function CopyButton(p: {
  text: string | (() => string);
  label?: string;
  iconOnly?: boolean;
  disabled?: boolean;
}): ReactElement;
export interface MenuEntry {
  label: string;
  /** A short hint on the right (a file type, a shortcut). */
  hint?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}
/** A button that opens a menu. */
export declare function MenuButton(p: {
  label: string;
  items: MenuEntry[];
  disabled?: boolean;
  icon?: ReactNode;
}): ReactElement;
export interface SaveOption {
  /** What it is (“Web page”). */
  label: string;
  /** The file's name with its extension. */
  name: string;
  mediaType?: string;
  data: () => string | Blob | Uint8Array | Promise<string | Blob | Uint8Array>;
}
/** “Save as…”: a menu of file types, or one button when there is only one. */
export declare function SaveMenu(p: {
  options: SaveOption[];
  disabled?: boolean;
  onError?: (message: string) => void;
}): ReactElement;
/** A field: its name, its control, and under it a hint or what is wrong. */
export declare function Field(p: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  /** Small text or a button at the right of the name (a count, “Clear”). */
  aside?: ReactNode;
  children: ReactNode;
}): ReactElement;
export declare const TextInput: FC<
  InputHTMLAttributes<HTMLInputElement> & {
    /** As high as a small button, for a bar. */
    compact?: boolean;
  }
>;
export declare const TextArea: FC<
  TextareaHTMLAttributes<HTMLTextAreaElement> & {
    /** Code: monospaced, no spelling check. */
    code?: boolean;
  }
>;
export declare function Select(
  p: Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> & {
    options: Array<
      | string
      | {
          value: string;
          label: string;
        }
    >;
    /** As high as a small button, for a bar. */
    compact?: boolean;
  },
): ReactElement;
/** An on/off setting: its name and one line about it, the switch at the right. */
export declare function Toggle(p: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}): ReactElement;
/** A few choices side by side, one of them on. */
export declare function Segmented<V extends string>(p: {
  /** What is chosen, for screen readers. */
  label: string;
  value: V;
  onChange: (v: V) => void;
  options: Array<{
    value: V;
    label: string;
    icon?: ReactNode;
  }>;
  disabled?: boolean;
  /** As wide as its place. */
  fill?: boolean;
  /** Shows the icons alone; the labels are their names and tooltips. */
  iconsOnly?: boolean;
}): ReactElement;
/** Settings most people leave alone, closed until opened. */
export declare function Options(p: {
  title?: string;
  /** What is chosen, shown while it is closed. */
  summary?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}): ReactElement;
/** A line about something the user should know, with what they can do about it. */
export declare function Notice(p: {
  kind?: "info" | "warning" | "error";
  title?: string;
  children?: ReactNode;
  actions?: ReactNode;
  onClose?: () => void;
}): ReactElement;
/** What a place shows before there is something in it. */
export declare function EmptyState(p: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
}): ReactElement;
/** A bordered group with a small heading. */
export declare function Panel(p: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}): ReactElement;
export declare function Badge(p: {
  tone?: "neutral" | "good" | "bad";
  children: ReactNode;
}): ReactElement;
/** A dialog over the app. Esc and a click beside it close it. */
export declare function Dialog(p: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}): ReactElement;
