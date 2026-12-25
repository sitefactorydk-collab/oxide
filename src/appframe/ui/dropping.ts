/** Files dropped anywhere on an app, or pasted. */
import { useEffect, useRef, useState } from "react";
import { files } from "../sdk";
import { fitsAccept } from "./pictures";

export interface FileRules {
  /** Which files, as extensions (`.zip`) and types (`image/*`). */
  accept: string[];
  maxMb?: number;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}

/**
 * Takes files dropped anywhere on the app or pasted with Ctrl+V, for a screen without a
 * `FileDrop` box. `over`: files are being dragged over the app; `pick` opens the file window;
 * `problem` says why a file was refused.
 */
export function useFileDrop({
  accept,
  maxMb = 10,
  multiple = false,
  disabled = false,
  onFiles,
}: FileRules): { over: boolean; problem: string | null; pick: () => void } {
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

  return {
    over: over && !disabled,
    problem,
    pick: () => void files.pick({ accept: accept.join(","), multiple }).then(take),
  };
}
