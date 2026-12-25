/** What an app keeps between visits: its inputs (the draft) and its results (the history). */
import { useCallback, useEffect, useRef, useState } from "react";
import { storage } from "../sdk";

const SAVE_AFTER_MS = 300;

/**
 * The app's inputs, kept between visits. Returns them, a function that changes some of them,
 * and whether the saved ones have been read.
 */
export function useDraft<T extends object>(
  initial: T,
  key = "draft",
): [T, (patch: Partial<T>) => void, boolean] {
  const [value, setValue] = useState(initial);
  const [ready, setReady] = useState(false);
  /** What the user changed before the saved ones came: it wins. */
  const touched = useRef<Partial<T>>({});
  const latest = useRef(initial);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    let alive = true;
    void storage
      .get<Partial<T>>(key)
      .catch(() => undefined)
      .then((saved) => {
        if (!alive) return;
        if (saved && typeof saved === "object") {
          latest.current = { ...latest.current, ...saved, ...touched.current };
          setValue(latest.current);
        }
        setReady(true);
      });
    return () => {
      alive = false;
    };
  }, [key]);

  const save = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    void storage.set(key, latest.current).catch(() => undefined);
  }, [key]);

  // Leaving within that moment still saves.
  useEffect(() => {
    const leave = () => timer.current !== undefined && save();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [save]);

  const change = useCallback(
    (patch: Partial<T>) => {
      touched.current = { ...touched.current, ...patch };
      latest.current = { ...latest.current, ...patch };
      setValue(latest.current);
      clearTimeout(timer.current);
      timer.current = setTimeout(save, SAVE_AFTER_MS);
    },
    [save],
  );
  return [value, change, ready];
}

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

export const HISTORY_LIMIT = 20;
/** The app's storage holds 10 MB in all; one result may take this much of it. */
const MAX_ENTRY_CHARS = 1_500_000;
const INDEX = "results";
const OFF = "results:off";
const keyOf = (id: string) => `results:${id}`;

/** The app's last results, newest first. `data` must be JSON; keep images small. */
export function useHistory<T>(): History<T> {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [enabled, setOn] = useState(true);
  const list = useRef<HistoryEntry[]>([]);
  const on = useRef(true);
  const loaded = useRef<Promise<void>>(undefined);

  useEffect(() => {
    let alive = true;
    loaded.current = (async () => {
      const [saved, off] = await Promise.all([
        storage.get<HistoryEntry[]>(INDEX).catch(() => undefined),
        storage.get<boolean>(OFF).catch(() => undefined),
      ]);
      if (!alive) return;
      list.current = Array.isArray(saved) ? saved : [];
      on.current = off !== true;
      setEntries(list.current);
      setOn(on.current);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const keep = useCallback(async (next: HistoryEntry[]) => {
    const gone = list.current.filter((e) => !next.some((n) => n.id === e.id));
    list.current = next;
    setEntries(next);
    await storage.set(INDEX, next);
    for (const e of gone) await storage.delete(keyOf(e.id)).catch(() => undefined);
  }, []);

  const add = useCallback(
    async (e: { title: string; note?: string; data: T }) => {
      await loaded.current;
      if (!on.current || JSON.stringify(e.data).length > MAX_ENTRY_CHARS) return null;
      const at = Date.now();
      const id = `${at.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      // Room for it: the oldest go first, more of them when the storage is full.
      for (let room = HISTORY_LIMIT - 1; ; room = Math.floor(room / 2)) {
        try {
          if (list.current.length > room) await keep(list.current.slice(0, room));
          await storage.set(keyOf(id), e.data);
          break;
        } catch {
          if (room === 0) return null;
        }
      }
      const entry = { id, at, title: e.title.slice(0, 200), note: (e.note ?? "").slice(0, 200) };
      await keep([entry, ...list.current]).catch(() => undefined);
      return id;
    },
    [keep],
  );

  const update = useCallback((id: string, data: T) => {
    if (list.current.some((e) => e.id === id)) {
      void storage.set(keyOf(id), data).catch(() => undefined);
    }
  }, []);

  return {
    entries,
    enabled,
    setEnabled: (v) => {
      on.current = v;
      setOn(v);
      void storage.set(OFF, !v).catch(() => undefined);
    },
    add,
    update,
    open: (id) => storage.get<T>(keyOf(id)).catch(() => undefined),
    remove: (id) => void keep(list.current.filter((e) => e.id !== id)).catch(() => undefined),
    clear: () => void keep([]).catch(() => undefined),
  };
}
