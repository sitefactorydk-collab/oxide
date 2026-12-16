import type { VideoFrame, VideoInfo } from "@/bindings";

/** The most stills taken from one video (`MAX_VIDEO_FRAMES` in the backend). */
export const MAX_STILLS = 16;
/** Stills are scaled to fit this many pixels on each side. */
const STILL_SIDE = 1024;
const JPEG_QUALITY = 0.8;
/** How long the player may take to open the file, or to show one moment of it. */
const LOAD_TIMEOUT_MS = 20_000;
const SEEK_TIMEOUT_MS = 10_000;

/**
 * Where stills are taken: one a second, spread evenly over longer videos (the middle of each
 * of up to {@link MAX_STILLS} equal parts).
 */
export function stillTimes(durationMs: number): number[] {
  if (!(durationMs > 0) || !Number.isFinite(durationMs)) return [0];
  const n = Math.min(MAX_STILLS, Math.max(1, Math.ceil(durationMs / 1000)));
  return Array.from({ length: n }, (_, i) => Math.round(((i + 0.5) * durationMs) / n));
}

/** A base64 string as a Blob. */
export function base64ToBlob(data: string, type: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Waits for `event` on the player; fails on an error or after `ms`. */
function once(video: HTMLVideoElement, event: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      clearTimeout(timer);
      video.removeEventListener(event, ok);
      video.removeEventListener("error", fail);
      fn();
    };
    const ok = () => done(resolve);
    const fail = () =>
      done(() => reject(new Error(video.error?.message || "the video couldn't be played")));
    const timer = setTimeout(
      () => done(() => reject(new Error("the video took too long to load"))),
      ms,
    );
    video.addEventListener(event, ok);
    video.addEventListener("error", fail);
  });
}

/**
 * Plays a video off-screen and takes stills from it as JPEGs (base64), for models that can
 * see images. The window's own player decodes it, so the formats are the ones it plays.
 */
export async function takeVideoStills(
  blob: Blob,
): Promise<{ frames: VideoFrame[]; info: VideoInfo }> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  try {
    const loaded = once(video, "loadeddata", LOAD_TIMEOUT_MS);
    video.src = url;
    await loaded;
    let duration = video.duration;
    if (!Number.isFinite(duration)) {
      // Recordings written as they're made (WebM) often don't say how long they are until
      // the player has looked at the end.
      const found = once(video, "seeked", SEEK_TIMEOUT_MS);
      video.currentTime = 1e7;
      await found;
      duration = Number.isFinite(video.duration) ? video.duration : video.currentTime;
    }
    const durationMs = Math.max(0, Math.round(duration * 1000));
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw new Error("the video has no picture");
    const scale = Math.min(1, STILL_SIDE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas to draw on");
    const frames: VideoFrame[] = [];
    for (const timeMs of stillTimes(durationMs)) {
      if (Math.abs(video.currentTime * 1000 - timeMs) > 1) {
        const seeked = once(video, "seeked", SEEK_TIMEOUT_MS);
        video.currentTime = timeMs / 1000;
        await seeked;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
      frames.push({ timeMs, data: dataUrl.slice(dataUrl.indexOf(",") + 1) });
    }
    return { frames, info: { durationMs, width, height } };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
