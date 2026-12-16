import { useCallback, useEffect, useRef, useState } from "react";
import { commands, type Attachment, type AttachmentSource } from "@/bindings";
import { formatBytes, maxAnyBytes } from "./limits";
import { useAttachmentLimits } from "./queries";
import { base64ToBlob, takeVideoStills } from "./videoStills";

/** A file in the composer: being prepared, ready to send, or refused. */
export interface PendingAttachment {
  key: string;
  name: string;
  status: "loading" | "ready" | "error";
  /** What a loading file is waiting for ("Taking stills…"). */
  detail?: string;
  attachment?: Attachment;
  error?: string;
}

let seq = 0;

/** Base64 of a browser File (clipboard, file input, HTML5 drop). */
export function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("couldn't read the file"));
    reader.onload = () => {
      const url = String(reader.result ?? "");
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** A name for a pasted image without one ("image.png" from the clipboard is common). */
function pastedName(file: File): string {
  if (file.name && file.name !== "image.png") return file.name;
  const ext = file.type.split("/")[1] ?? "png";
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `Pasted image ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}.${ext}`;
}

/**
 * A video with the stills models get, taken by the window's player from `file` (or from the
 * stored copy). If none can be taken it's still attached, with a note saying so.
 */
async function withStills(a: Attachment, file?: Blob): Promise<Attachment> {
  try {
    let blob = file;
    if (!blob) {
      const media = await commands.attachmentMedia(a.path);
      if (media.status !== "ok") throw new Error(media.error.message);
      blob = base64ToBlob(media.data, a.mediaType);
    }
    const { frames, info } = await takeVideoStills(blob);
    const res = await commands.saveVideoFrames(a, frames, info);
    if (res.status !== "ok") throw new Error(res.error.message);
    return res.data;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return { ...a, note: `No stills could be taken (${why}), so models only get its name.` };
  }
}

/**
 * The composer's attachments. Files are prepared by the backend as soon as they're added
 * (copied, resized, checked), so problems show on the chip before sending.
 */
export function useAttachments() {
  const limits = useAttachmentLimits();
  const [items, setItems] = useState<PendingAttachment[]>([]);
  const itemsRef = useRef(items);
  const alive = useRef(true);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const update = useCallback((key: string, patch: Partial<PendingAttachment>) => {
    if (!alive.current) return;
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  }, []);

  const start = useCallback(
    (entries: Array<{ name: string; source: () => Promise<AttachmentSource>; file?: Blob }>) => {
      const room = Math.max(0, limits.maxFiles - itemsRef.current.length);
      const added: PendingAttachment[] = entries.map((e, i) => {
        seq += 1;
        return i < room
          ? { key: `att-${seq}`, name: e.name, status: "loading" }
          : {
              key: `att-${seq}`,
              name: e.name,
              status: "error",
              error: `At most ${limits.maxFiles} files can be sent with one message.`,
            };
      });
      itemsRef.current = [...itemsRef.current, ...added];
      setItems(itemsRef.current);
      added.forEach((item, i) => {
        if (item.status !== "loading") return;
        void (async () => {
          try {
            const source = await entries[i]!.source();
            const res = await commands.prepareAttachment(source);
            if (res.status === "ok" && res.data.kind === "video") {
              update(item.key, { name: res.data.name, detail: "Taking stills…" });
              const video = await withStills(res.data, entries[i]!.file);
              update(item.key, { status: "ready", attachment: video, detail: undefined });
            } else if (res.status === "ok") {
              update(item.key, { status: "ready", attachment: res.data, name: res.data.name });
            } else {
              update(item.key, { status: "error", error: res.error.message });
            }
          } catch (e) {
            update(item.key, {
              status: "error",
              error: e instanceof Error ? e.message : `${item.name} couldn't be read.`,
            });
          }
        })();
      });
    },
    [limits.maxFiles, update],
  );

  /** Files on disk (native picker, Tauri drag and drop). */
  const addPaths = useCallback(
    (paths: string[]) =>
      start(
        paths.map((path) => ({
          name: baseName(path),
          source: () => Promise.resolve({ kind: "path", path } as AttachmentSource),
        })),
      ),
    [start],
  );

  /** Browser files (clipboard, file input, HTML5 drop). `pasted` names unnamed images. */
  const addFiles = useCallback(
    (files: File[], pasted = false) => {
      const max = maxAnyBytes(limits);
      start(
        files.map((file) => {
          const name = pasted ? pastedName(file) : file.name || "file";
          return {
            name,
            file,
            source: async () => {
              if (file.size > max) {
                throw new Error(
                  `${name} is too large (${formatBytes(file.size)}). The limit is ${formatBytes(max)}.`,
                );
              }
              return { kind: "bytes", name, data: await readBase64(file) } as AttachmentSource;
            },
          };
        }),
      );
    },
    [limits, start],
  );

  /**
   * Attachments the backend makes itself (an MCP prompt or resource): a chip shows `name`
   * while `run` works, then the attachments it returns.
   */
  const addPrepared = useCallback(
    (name: string, run: () => Promise<Attachment[]>) => {
      seq += 1;
      const key = `att-${seq}`;
      itemsRef.current = [...itemsRef.current, { key, name, status: "loading" }];
      setItems(itemsRef.current);
      run()
        .then((atts) => {
          if (!alive.current) return;
          setItems((prev) =>
            prev.flatMap((i) =>
              i.key === key
                ? atts.map((a) => {
                    seq += 1;
                    return {
                      key: `att-${seq}`,
                      name: a.name,
                      status: "ready" as const,
                      attachment: a,
                    };
                  })
                : [i],
            ),
          );
        })
        .catch((e: unknown) =>
          update(key, {
            status: "error",
            error: e instanceof Error ? e.message : `${name} couldn't be added.`,
          }),
        );
    },
    [update],
  );

  const remove = useCallback((key: string) => {
    setItems((prev) => prev.filter((i) => i.key !== key));
  }, []);

  const clear = useCallback(() => setItems([]), []);

  const ready = items.flatMap((i) => (i.status === "ready" && i.attachment ? [i.attachment] : []));
  const busy = items.some((i) => i.status === "loading");
  return { items, ready, busy, addPaths, addFiles, addPrepared, remove, clear, limits };
}
