/** Getting files into an app: pick, drop anywhere on it, or paste (Ctrl+V). */
import { Upload } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { files } from "../sdk";
import { fitsAccept } from "./pictures";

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
  maxMb = 10,
  multiple = false,
  disabled = false,
  compact = false,
  icon,
  onFiles,
}: FileDropProps) {
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const take = (list: File[]) => {
    if (list.length === 0) return;
    const good: File[] = [];
    const why: string[] = [];
    for (const f of list) {
      if (!fitsAccept(f, accept)) why.push(`${f.name} isn't a file this app can use.`);
      else if (f.size > maxMb * 1024 * 1024) why.push(`${f.name} is larger than ${maxMb} MB.`);
      else good.push(f);
    }
    if (!multiple && good.length > 1) {
      good.length = 1;
      why.push("Only the first file was used.");
    }
    setProblem(why.length ? why.join(" ") : null);
    if (good.length) onFiles(good);
  };
  const latest = useRef({ take, disabled });
  latest.current = { take, disabled };

  useEffect(() => {
    // Without files it is a text or a piece of the page being dragged: not ours.
    const has = (dt: DataTransfer | null) =>
      Boolean(dt) &&
      (Array.from(dt?.types ?? []).includes("Files") || (dt?.files?.length ?? 0) > 0);
    const onOver = (e: DragEvent) => {
      if (!has(e.dataTransfer)) return;
      e.preventDefault();
      if (!latest.current.disabled) setOver(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const onDrop = (e: DragEvent) => {
      setOver(false);
      if (!has(e.dataTransfer)) return;
      e.preventDefault();
      if (!latest.current.disabled) latest.current.take(Array.from(e.dataTransfer?.files ?? []));
    };
    const onPaste = (e: ClipboardEvent) => {
      const list = Array.from(e.clipboardData?.files ?? []);
      // Text copied from Word or Excel comes with a picture of itself: in a field, the text wins.
      const typing = e.target instanceof HTMLElement && e.target.matches("input, textarea");
      if (list.length === 0 || (typing && e.clipboardData?.getData("text/plain"))) return;
      e.preventDefault();
      if (!latest.current.disabled) latest.current.take(list);
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, []);

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        disabled={disabled}
        onClick={() => void files.pick({ accept: accept.join(","), multiple }).then(take)}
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
