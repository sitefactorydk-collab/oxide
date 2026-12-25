/** Getting files into an app: pick, drop anywhere on it, or paste (Ctrl+V). */
import { Upload } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useFileDrop } from "./dropping";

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
export function FileDrop({
  label,
  hint,
  accept,
  maxMb,
  multiple,
  disabled,
  compact = false,
  icon,
  onFiles,
}: FileDropProps) {
  const { over, problem, pick } = useFileDrop({ accept, maxMb, multiple, disabled, onFiles });
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        disabled={disabled}
        onClick={pick}
        className={cn(
          "flex w-full items-center rounded-[8px] border border-dashed transition-colors outline-none",
          "focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:opacity-60",
          compact
            ? "gap-2.5 px-3 py-2 text-left"
            : "flex-col justify-center gap-2 px-4 py-7 text-center",
          over ? "border-accent bg-accent-soft" : "border-line-strong hover:bg-hover",
        )}
      >
        <span aria-hidden className="shrink-0 text-fg-muted [&_svg]:size-5">
          {icon ?? <Upload />}
        </span>
        <span className="min-w-0">
          <span className="block text-[13px] font-medium text-fg">{label}</span>
          <span className="block text-[12px] leading-snug text-fg-muted">{hint}</span>
        </span>
      </button>
      {problem && (
        <p role="alert" className="text-[12px] leading-snug text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}
