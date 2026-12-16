import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Pause, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { commands } from "@/bindings";
import { unwrap } from "@/lib/api";

/** Delay between frames while playing (each frame is fetched as it comes up). */
const PLAY_STEP_MS = 60;

/**
 * A small player over a playtest recording's frames (Phase 46g): play/pause, a scrubber, the
 * frame number and time, and the watched values at that frame. Frames come one at a time from
 * the `recording_frame` command, so nothing large lives in the transcript.
 */
export function RecordingPlayer({
  conversationId,
  recording,
}: {
  conversationId: string;
  recording: string;
}) {
  const [n, setN] = useState(1);
  const [playing, setPlaying] = useState(false);
  const frame = useQuery({
    queryKey: ["recording", conversationId, recording, n],
    queryFn: () => unwrap(commands.recordingFrame(conversationId, recording, n)),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    enabled: conversationId !== "",
  });
  const f = frame.data;
  const count = f?.count ?? 0;

  // Playing moves on once the shown frame is the one asked for, and stops at the end.
  useEffect(() => {
    if (!playing || !f || f.n !== n || frame.isPlaceholderData) return;
    if (n >= count) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setN((k) => Math.min(count, k + 1)), PLAY_STEP_MS);
    return () => clearTimeout(t);
  }, [playing, f, n, count, frame.isPlaceholderData]);

  if (frame.error && !f) {
    return (
      <p className="border-t border-line px-3 py-2 text-sm text-fg-subtle">
        The recording {recording} isn’t available any more.
      </p>
    );
  }
  if (!f) return null;
  return (
    <figure
      aria-label={`Recording ${recording}`}
      className="flex flex-col gap-2 border-t border-line px-3 py-3"
    >
      <img
        alt={`Frame ${f.n} of recording ${recording}`}
        src={f.dataUrl}
        className="max-h-72 w-full rounded-lg border border-line bg-black object-contain"
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          onClick={() => {
            if (!playing && n >= count) setN(1);
            setPlaying((p) => !p);
          }}
          className="grid size-7 shrink-0 place-items-center rounded-md text-fg-muted hover:bg-hover hover:text-fg"
        >
          {playing ? (
            <Pause aria-hidden className="size-4" />
          ) : (
            <Play aria-hidden className="size-4" />
          )}
        </button>
        <input
          type="range"
          aria-label="Frame"
          min={1}
          max={Math.max(1, count)}
          value={n}
          onChange={(e) => {
            setPlaying(false);
            setN(Number(e.target.value));
          }}
          className="min-w-0 flex-1 accent-current"
        />
        <span className="shrink-0 text-xs tabular-nums text-fg-subtle">
          Frame {f.n} / {count} · {(f.tMs / 1000).toFixed(2)} s
        </span>
      </div>
      {f.values.length > 0 && (
        <figcaption>
          <ul aria-label="Watched values" className="flex flex-col gap-0.5">
            {f.values.map((v, i) => (
              <li key={i} className="truncate font-mono text-xs text-fg-muted" title={v}>
                {v}
              </li>
            ))}
          </ul>
        </figcaption>
      )}
    </figure>
  );
}
