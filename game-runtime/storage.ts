// Saves. A test keeps its own in memory, so the player's are never touched, and a repeated run
// finds what the first one found. Moments are kept in a database of the runtime's own, away from
// the game's `localStorage`.

export type Saves = Record<string, string>;

export function readSaves(from: Storage | null): Saves {
  const out: Saves = {};
  if (!from) return out;
  for (let i = 0; i < from.length; i++) {
    const k = from.key(i);
    if (k !== null) out[k] = from.getItem(k) ?? "";
  }
  return out;
}

/** The page's storage, or null where the browser refuses it. */
export function pageStorage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

/** Something that works like `localStorage` and forgets everything with the page. */
export function memoryStorage(start: Saves): Storage {
  const kept = new Map(Object.entries(start));
  const own = {
    getItem: (k: string) => kept.get(String(k)) ?? null,
    setItem: (k: string, v: string) => void kept.set(String(k), String(v)),
    removeItem: (k: string) => void kept.delete(String(k)),
    clear: () => kept.clear(),
    key: (i: number) => [...kept.keys()][i] ?? null,
  };
  return new Proxy(own as unknown as Storage, {
    get: (t, k) => (k === "length" ? kept.size : k in t ? Reflect.get(t, k) : kept.get(String(k))),
    set: (_, k, v) => (kept.set(String(k), String(v)), true),
    has: (t, k) => k in t || kept.has(String(k)),
    deleteProperty: (_, k) => (kept.delete(String(k)), true),
    ownKeys: () => [...kept.keys()],
    getOwnPropertyDescriptor: (_, k) =>
      kept.has(String(k))
        ? { value: kept.get(String(k)), writable: true, enumerable: true, configurable: true }
        : undefined,
  });
}

/** Puts test storage in the place of the page's own. */
export function useMemory(start: Saves) {
  const put = (name: string, value: Storage) =>
    Object.defineProperty(window, name, { configurable: true, get: () => value });
  put("localStorage", memoryStorage(start));
  put("sessionStorage", memoryStorage({}));
}

const DATABASE = "oxide-game";
const TABLE = "moments";

/** Kept things by name, for this page's address. */
export class Shelf<T extends { name: string }> {
  private readonly memory = new Map<string, T>();
  private readonly page = `${location.pathname} `;

  private async table<R>(
    mode: IDBTransactionMode,
    ask: (t: IDBObjectStore) => IDBRequest<R>,
  ): Promise<R> {
    const done = <X>(r: IDBRequest<X>) =>
      new Promise<X>((ok, no) => {
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error ?? new Error("The database refused."));
      });
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(TABLE);
    const db = await done(open);
    try {
      return await done(ask(db.transaction(TABLE, mode).objectStore(TABLE)));
    } finally {
      db.close();
    }
  }

  async put(x: T) {
    this.memory.delete(x.name);
    this.memory.set(x.name, x);
    // Without a database (a private window) they last as long as the page.
    await this.table("readwrite", (t) => t.put(x, this.page + x.name)).catch(() => {});
  }

  async get(name: string): Promise<T | undefined> {
    const here = this.memory.get(name);
    if (here) return here;
    return this.table<T>("readonly", (t) => t.get(this.page + name)).catch(() => undefined);
  }

  async all(): Promise<T[]> {
    const range = () => IDBKeyRange.bound(this.page, `${this.page}\uffff`);
    const kept = await this.table<T[]>("readonly", (t) => t.getAll(range())).catch(() => []);
    const all = new Map(kept.map((x) => [x.name, x]));
    for (const [k, x] of this.memory) all.set(k, x);
    return [...all.values()];
  }
}
