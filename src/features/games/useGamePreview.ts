import { useCallback, useEffect, useRef, type RefObject } from "react";
import { commands, events, type GameConsoleLine, type GamePreviewReport } from "@/bindings";
import { errorsFirst, type ConsoleState } from "./consoleLines";
import type { GameLink } from "./GameFrame";

/** How long the reloaded game may take to draw something (or fail) before the report. */
const DRAW_MS = 12_000;
/** How long it may still take to draw after an error. */
const DRAW_AFTER_ERROR_MS = 1_500;
/** The longest side of the picture; Oxide checks it again. */
const PICTURE_SIDE = 1280;
const CLOSE_SIDE = 900;
/** Console lines passed on; Oxide shows the model fewer. */
const MAX_LINES = 100;

/** What the running page has done since it was loaded. */
export interface PageRun {
  /** Counts page loads. */
  loads: number;
  drawn: boolean;
  output: ConsoleState;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Answers the AI's `game_preview` (Phase 51): loads the game again, lets it run, and reports
 * its console and a picture. One at a time.
 */
export function useGamePreview(
  id: string,
  run: RefObject<PageRun>,
  link: RefObject<GameLink | null>,
  reload: () => void,
  /** Whether the AI is looking now: the game must draw, also behind the Code view. */
  onLooking: (looking: boolean) => void,
) {
  const check = useCallback(
    async (waitMs: number, lookAt: string | null): Promise<GamePreviewReport> => {
      const before = run.current.loads;
      reload();
      const started = () => run.current.loads > before;
      const failed = () => run.current.output.lines.some((l) => l.level === "error");
      const until = Date.now() + DRAW_MS;
      while (Date.now() < until && !(started() && (run.current.drawn || failed()))) {
        await sleep(100);
      }
      // An error may come just before the first drawing (a missing sound): that ends the wait
      // above, but the game still gets a moment to draw.
      const grace = Date.now() + Math.max(waitMs, DRAW_AFTER_ERROR_MS);
      while (started() && !run.current.drawn && Date.now() < grace) await sleep(50);
      // While it runs, the bridge watches how things move.
      const began = Date.now();
      const seen =
        started() && run.current.drawn && link.current
          ? await link.current.study(lookAt, waitMs, CLOSE_SIDE)
          : null;
      if (run.current.drawn) await sleep(Math.max(0, waitMs - (Date.now() - began)));
      const { drawn, output } = run.current;
      const picture = drawn && link.current ? await link.current.capture(PICTURE_SIDE) : null;
      const why = picture && !picture.data ? (picture.why ?? "The picture failed.") : null;
      const hidden =
        !drawn && document.visibilityState === "hidden"
          ? "Oxide's window is minimized or hidden, and a hidden game doesn't draw."
          : null;
      return {
        started: started(),
        drawn,
        console: errorsFirst(output)
          .slice(0, MAX_LINES)
          .map((l): GameConsoleLine => ({
            level: l.level,
            text: l.text,
            at: l.at ?? null,
            count: l.count,
          })),
        picture: picture?.data ?? null,
        seen: seen?.notes ?? [],
        closeUp: seen?.data ?? null,
        note: hidden ?? why,
      };
    },
    [run, link, reload],
  );
  const latest = useRef({ check, onLooking });
  useEffect(() => {
    latest.current = { check, onLooking };
  }, [check, onLooking]);

  useEffect(() => {
    let closed = false;
    let stop: (() => void) | undefined;
    let queue: Promise<unknown> = Promise.resolve();
    void events.gamePreviewRequest
      .listen(({ payload }) => {
        if (payload.gameId !== id) return;
        queue = queue.then(async () => {
          if (closed) return;
          latest.current.onLooking(true);
          const report = await latest.current
            .check(payload.waitMs, payload.lookAt)
            .finally(() => latest.current.onLooking(false));
          await commands.answerGamePreview(payload.requestId, report).catch(() => {});
        });
      })
      .then((u) => {
        if (closed) u();
        else stop = u;
      });
    return () => {
      closed = true;
      stop?.();
    };
  }, [id]);
}
