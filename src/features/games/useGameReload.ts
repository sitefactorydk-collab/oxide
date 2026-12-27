import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { events } from "@/bindings";
import { githubIdOfGame, githubKeys } from "@/features/github/queries";
import { gameKeys } from "./queries";

export interface GameReload {
  /** Changes when the game loads again. */
  key: number;
  /** The AI changed files since the game was loaded, and its reply still runs. */
  stale: boolean;
  /** Loads the game again, with its files as they are now, and gives it the keyboard. */
  reload: () => void;
  /** The same on Oxide's own account: a game that didn't have the keyboard doesn't take it. */
  refresh: () => void;
  /** Whether the game that starts now may take the keyboard. */
  mayFocus: () => boolean;
  /** The user changed files here (the Code view, a restore): reads them again and reloads. */
  changed: () => Promise<void>;
}

/**
 * Keeps a running game and its files in step (Phase 51): during a reply that changes files the
 * game stays as it is and says so; when the reply ends it loads again.
 */
export function useGameReload(id: string): GameReload {
  const qc = useQueryClient();
  const [key, setKey] = useState(0);
  const [stale, setStale] = useState(false);
  const staleNow = useRef(false);
  const mark = useCallback((v: boolean) => {
    staleNow.current = v;
    setStale(v);
  }, []);
  const focus = useRef(true);
  const load = useCallback(
    (mayFocus: boolean) => {
      focus.current = mayFocus;
      mark(false);
      setKey((k) => k + 1);
    },
    [mark],
  );
  const reload = useCallback(() => load(true), [load]);
  const refresh = useCallback(
    () => load(document.activeElement instanceof HTMLIFrameElement),
    [load],
  );
  const mayFocus = useCallback(() => focus.current, []);
  const readAgain = useCallback(
    () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: gameKeys.files(id) }),
        // What there is to push to GitHub.
        qc.invalidateQueries({ queryKey: githubKeys.app(githubIdOfGame(id)) }),
        // A page that came back, or went away.
        qc.invalidateQueries({ queryKey: gameKeys.list() }),
      ]),
    [id, qc],
  );

  useEffect(() => {
    let closed = false;
    let stop: (() => void) | undefined;
    void events.gameFilesChanged
      .listen(({ payload }) => {
        if (payload.gameId !== id) return;
        void readAgain();
        if (!payload.ended) return mark(true);
        void qc.invalidateQueries({ queryKey: gameKeys.checkpoints(id) });
        // `game_preview` or the user may have loaded the last change already.
        if (staleNow.current) refresh();
      })
      .then((u) => {
        if (closed) u();
        else stop = u;
      });
    return () => {
      closed = true;
      stop?.();
    };
  }, [id, mark, qc, readAgain, refresh]);

  const changed = useCallback(async () => {
    await readAgain();
    void qc.invalidateQueries({ queryKey: gameKeys.checkpoints(id) });
    refresh();
  }, [id, qc, readAgain, refresh]);
  return useMemo(
    () => ({ key, stale, reload, refresh, mayFocus, changed }),
    [key, stale, reload, refresh, mayFocus, changed],
  );
}
