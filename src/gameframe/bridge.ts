/**
 * The game bridge (Phase 50): a small script Oxide's preview server puts at the top of a
 * game's page, only while the game is open in Creative Studio. It passes the console, errors
 * and files that failed to load to Oxide's window, says when the game first drew something,
 * and takes a picture of the canvas when asked. For the Scene view (Phase 51b) it lists the
 * objects of a three.js game, boxes the selected one and finds the one under the mouse
 * (`scene.ts`). The game's own files aren't changed, and in a browser tab of its own (no window
 * around it) the bridge does nothing.
 *
 * Built with what it imports to one classic script, `crates/oxide-agent/src/games/bridge.js`,
 * by `npm run game-bridge` (a Vitest test fails when that file is stale).
 */
import {
  MAX_NODES,
  type GameLogEntry,
  type GameLogLevel,
  type GameToHost,
  type HostToGame,
} from "./protocol";
import { ModelFiles, readModel, SceneWatch } from "./scene";

/** Filled in by the preview server: the origins of Oxide's own window. */
declare const __OXIDE_APP_ORIGINS__: string[];

type Unsent = GameToHost extends infer M
  ? M extends { nonce: string }
    ? Omit<M, "nonce">
    : never
  : never;

(() => {
  const host = window.parent;
  if (host === window) return;
  const origin = window.location.ancestorOrigins?.[0];
  if (!origin || !__OXIDE_APP_ORIGINS__.includes(origin)) return;

  const MAX_LINE = 4000;
  const MAX_BATCH = 100;
  const FLUSH_MS = 100;

  let nonce: string | null = null;
  const waiting: Unsent[] = [];
  const post = (m: Unsent) => {
    if (nonce === null) {
      if (waiting.length < 200) waiting.push(m);
      return;
    }
    host.postMessage({ ...m, nonce } as GameToHost, origin);
  };

  // --- The console and errors ---------------------------------------------------------

  let batch: GameLogEntry[] = [];
  let dropped = 0;
  let timer = 0;
  const later = window.setTimeout.bind(window);
  const flush = () => {
    timer = 0;
    if (batch.length === 0 && dropped === 0) return;
    post({ source: "oxide-game", type: "log", entries: batch, dropped });
    batch = [];
    dropped = 0;
  };
  const log = (level: GameLogLevel, text: string, at?: string) => {
    if (batch.length >= MAX_BATCH) {
      // An error is worth more than a line of chatter.
      const spare =
        level === "error" ? batch.findIndex((e) => e.level !== "error" && e.level !== "warn") : -1;
      dropped += 1;
      if (spare < 0) return;
      batch.splice(spare, 1);
    }
    const line = text.length > MAX_LINE ? `${text.slice(0, MAX_LINE - 1)}…` : text;
    batch.push(at ? { level, text: line, at: at.slice(0, 500) } : { level, text: line });
    if (!timer) timer = later(flush, FLUSH_MS);
  };

  /** An address in the game's folder as a relative path; others stay whole. */
  const short = (url: string): string => {
    try {
      const u = new URL(url, window.location.href);
      if (u.origin !== window.location.origin) return url;
      const path = decodeURIComponent(u.pathname).replace(/^\/p\/[^/]+/, "");
      return path.replace(/^\//, "") || "index.html";
    } catch {
      return url;
    }
  };
  const place = (file?: string, line?: number, col?: number) =>
    file && line ? `${short(file)}:${line}${col ? `:${col}` : ""}` : undefined;

  /** The first place in a stack that isn't the bridge itself (`skip` frames from the top). */
  const placeIn = (stack: string | undefined, skip: number) => {
    const found = [...(stack ?? "").matchAll(/((?:https?|blob):[^\s()]+?):(\d+):(\d+)/g)][skip];
    return found ? place(found[1], Number(found[2]), Number(found[3])) : undefined;
  };

  const show = (v: unknown, depth = 0): string => {
    try {
      if (typeof v === "string") return depth ? JSON.stringify(v.slice(0, 200)) : v;
      if (typeof v === "function") return `function ${v.name || "(anonymous)"}`;
      if (v instanceof Error) return depth ? `${v.name}: ${v.message}` : (v.stack ?? String(v));
      if (typeof v !== "object" || v === null) return String(v);
      if (v instanceof Node) return `<${v.nodeName.toLowerCase()}>`;
      if (ArrayBuffer.isView(v)) return `${v.constructor.name}(${v.byteLength} bytes)`;
      const name = v.constructor?.name;
      if (depth >= 2) return Array.isArray(v) ? "[…]" : `${name ?? "Object"} {…}`;
      if (Array.isArray(v)) {
        const more = v.length > 20 ? `, … ${v.length - 20} more` : "";
        return `[${v
          .slice(0, 20)
          .map((x) => show(x, depth + 1))
          .join(", ")}${more}]`;
      }
      const keys = Object.keys(v);
      const body = keys
        .slice(0, 12)
        .map((k) => `${k}: ${show((v as Record<string, unknown>)[k], depth + 1)}`)
        .join(", ");
      const kind = name && name !== "Object" ? `${name} ` : "";
      return `${kind}{${body}${keys.length > 12 ? ", …" : ""}}`;
    } catch {
      return "(can't be shown)";
    }
  };
  /** The arguments as one line, with `%s`-style placeholders filled in. */
  const line = (args: unknown[]): string => {
    if (typeof args[0] === "string" && /%[sdifoOc]/.test(args[0])) {
      let rest = args.slice(1);
      const first = args[0].replace(/%([sdifoOc%])/g, (all, k: string) => {
        if (k === "%") return "%";
        if (rest.length === 0) return all;
        const [v, ...left] = rest;
        rest = left;
        return k === "c" ? "" : show(v);
      });
      return [first, ...rest.map((a) => show(a))].join(" ");
    }
    return args.map((a) => show(a)).join(" ");
  };

  for (const level of ["error", "warn", "info", "log", "debug"] as const) {
    const original = console[level];
    console[level] = (...args: unknown[]) => {
      original.apply(console, args);
      // Finding the place costs a stack; it is worth it for problems only.
      const at = level === "error" || level === "warn" ? placeIn(new Error().stack, 1) : undefined;
      log(level, line(args), at);
    };
  }

  // Before the page's own scripts can change it.
  const get = window.fetch?.bind(window);
  const files = new ModelFiles((url) => readModel(get, url));
  const noteModel = (url: string) => {
    if (!/\.(glb|gltf)([?#]|$)/i.test(url)) return;
    const name = short(url);
    // `short` leaves an address of another site whole.
    if (name !== url) files.loaded(url, name.split(/[?#]/)[0] ?? name);
  };

  const reported = new Set<string>();
  const failedLoad = (url: string, why: string) => {
    const name = short(url);
    if (reported.has(name) || reported.size > 500) return;
    reported.add(name);
    log("error", `Couldn't load ${name}${why}`);
  };
  window.addEventListener(
    "error",
    (e: Event) => {
      const t = e.target;
      if (e instanceof ErrorEvent) {
        const what = e.message || (e.error ? show(e.error, 1) : "Script error");
        log("error", what, place(e.filename, e.lineno, e.colno));
        return;
      }
      if (!(t instanceof Element)) return;
      const url =
        t.getAttribute("src") ?? t.getAttribute("href") ?? t.getAttribute("data") ?? undefined;
      if (!url) return;
      // A module script also fails when something it imports is missing.
      const module = t instanceof HTMLScriptElement && t.type === "module";
      later(() => failedLoad(url, module ? " (or a file it imports)" : ""), 50);
    },
    true,
  );
  window.addEventListener("unhandledrejection", (e) => {
    const r: unknown = e.reason;
    const stack = r instanceof Error ? r.stack : undefined;
    log("error", `Uncaught (in promise) ${show(r, 1)}`, placeIn(stack, 0));
  });
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const status = (e as PerformanceResourceTiming & { responseStatus?: number })
          .responseStatus;
        if (status && status >= 400) failedLoad(e.name, ` (${status})`);
        else noteModel(e.name);
      }
    }).observe({ type: "resource", buffered: true });
  } catch {
    // Not offered by this web view: missing files still show through error events.
  }

  // --- The first frame -----------------------------------------------------------------

  const restore: Array<() => void> = [];
  let drawn = false;
  const onDraw = () => {
    if (drawn) return;
    drawn = true;
    for (const r of restore) r();
    later(() => post({ source: "oxide-game", type: "drawn" }), 0);
  };
  const watch = (type: { prototype: object } | undefined, names: string[]) => {
    if (!type) return;
    const proto = type.prototype as Record<string, unknown>;
    for (const name of names) {
      const original = proto[name];
      if (typeof original !== "function") continue;
      const wrapped = function (this: unknown, ...args: unknown[]): unknown {
        onDraw();
        return original.apply(this, args);
      };
      proto[name] = wrapped;
      restore.push(() => {
        if (proto[name] === wrapped) proto[name] = original;
      });
    }
  };
  const w = window as unknown as Record<string, { prototype: object } | undefined>;
  watch(w.CanvasRenderingContext2D, [
    "fillRect",
    "drawImage",
    "fill",
    "stroke",
    "strokeRect",
    "fillText",
    "putImageData",
  ]);
  watch(w.WebGLRenderingContext, ["drawArrays", "drawElements"]);
  watch(w.WebGL2RenderingContext, [
    "drawArrays",
    "drawElements",
    "drawArraysInstanced",
    "drawElementsInstanced",
    "drawRangeElements",
  ]);
  watch(w.GPUQueue, ["submit"]);

  // --- Pictures ------------------------------------------------------------------------

  /** Of `from`, else of the page's largest canvas. */
  const picture = (
    maxSide: number,
    from?: HTMLCanvasElement,
  ): { data: string | null; problem?: string } => {
    let best: HTMLCanvasElement | null = from ?? null;
    if (!best) {
      for (const c of document.querySelectorAll("canvas")) {
        if (c.width * c.height > (best ? best.width * best.height : 0)) best = c;
      }
    }
    if (!best) return { data: null, problem: "The page has no canvas." };
    const scale = Math.min(1, maxSide / Math.max(best.width, best.height));
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(best.width * scale));
    out.height = Math.max(1, Math.round(best.height * scale));
    const g = out.getContext("2d");
    if (!g) return { data: null, problem: "The canvas couldn't be read." };
    try {
      g.drawImage(best, 0, 0, out.width, out.height);
      const seen = g.getImageData(0, 0, out.width, out.height).data;
      let empty = true;
      for (let i = 3; i < seen.length && empty; i += 4 * 7) empty = seen[i] === 0;
      if (empty) return { data: null, problem: "The canvas was empty." };
      // Canvases may be see-through; the page shows behind them.
      g.globalCompositeOperation = "destination-over";
      for (const color of [getComputedStyle(document.body).backgroundColor, "#000"]) {
        g.fillStyle = color;
        g.fillRect(0, 0, out.width, out.height);
      }
      return { data: out.toDataURL("image/jpeg", 0.82) };
    } catch {
      return { data: null, problem: "The canvas shows files from another site." };
    }
  };

  // --- The scene (Phase 51b) --------------------------------------------------------------

  const scene = new SceneWatch(files);
  /** Sends the tree, waiting a moment for the names of models that are new. */
  const sendTree = async (id: number) => {
    await Promise.race([files.ready(), new Promise((r) => later(r, 1500))]);
    let nodes: ReturnType<SceneWatch["tree"]> = [];
    let problem: string | undefined;
    try {
      nodes = scene.tree(MAX_NODES);
      if (nodes.length === 0) problem = scene.problem();
    } catch {
      problem = "The game's scene couldn't be read.";
    }
    post({ source: "oxide-game", type: "scene", id, nodes, ...(problem ? { problem } : {}) });
  };
  const sendObject = (id: number, find: () => ReturnType<SceneWatch["select"]>) => {
    let object: ReturnType<SceneWatch["select"]> = null;
    try {
      object = find();
    } catch {
      // Something in the game's objects isn't as three.js makes it.
    }
    post({ source: "oxide-game", type: "object", id, object });
  };
  const sendStudy = async (m: Extract<HostToGame, { type: "study" }>) => {
    let seen: Awaited<ReturnType<SceneWatch["study"]>> = { notes: [], data: null };
    try {
      seen = await scene.study(
        m.look,
        m.ms,
        (ms) => new Promise((r) => later(r, ms)),
        (canvas) => picture(m.maxSide, canvas).data,
      );
    } catch {
      // Something in the game's objects isn't as three.js makes it: the rest of the report stands.
    }
    post({ source: "oxide-game", type: "studied", id: m.id, ...seen });
  };
  let cursor: HTMLStyleElement | null = null;
  const setPicking = (on: boolean) => {
    if (on === (cursor !== null)) return;
    if (on) {
      document.exitPointerLock?.();
      cursor = document.createElement("style");
      cursor.textContent = "*{cursor:crosshair!important}";
      document.documentElement.append(cursor);
    } else {
      cursor?.remove();
      cursor = null;
    }
  };
  // First in line, so while picking no click reaches the game.
  for (const type of [
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "click",
    "dblclick",
    "auxclick",
    "contextmenu",
    "touchstart",
    "touchend",
  ]) {
    window.addEventListener(
      type,
      (e) => {
        if (!cursor) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        const p = e as PointerEvent;
        if (type === "pointerdown" && p.button === 0) {
          sendObject(0, () => scene.pick(p.clientX, p.clientY));
        }
      },
      { capture: true, passive: false },
    );
  }

  // --- Oxide's side --------------------------------------------------------------------

  window.addEventListener("message", (e: MessageEvent<unknown>) => {
    if (e.source !== host || e.origin !== origin) return;
    const m = e.data as HostToGame | null;
    if (typeof m !== "object" || m === null || m.source !== "oxide-host") return;
    // Oxide's messages are its own business, not the game's.
    e.stopImmediatePropagation();
    if (m.type === "connect") {
      nonce = m.nonce;
      for (const x of waiting.splice(0)) post(x);
      return;
    }
    if (m.nonce !== nonce) return;
    if (m.type === "scene") void sendTree(m.id);
    if (m.type === "study") void sendStudy(m);
    if (m.type === "select") sendObject(m.id, () => scene.select(m.object));
    if (m.type === "pick") setPicking(m.on);
    if (m.type === "capture") {
      let done = false;
      const answer = () => {
        if (done) return;
        done = true;
        post({ source: "oxide-game", type: "picture", id: m.id, ...picture(m.maxSide) });
      };
      // After the game's own callback of the next frame, while what it drew is still there
      // (a WebGL canvas is empty once it has been shown). Hidden pages get no frames.
      window.requestAnimationFrame(answer);
      later(answer, 1000);
    }
  });
  host.postMessage({ source: "oxide-game", type: "hello" } satisfies GameToHost, origin);
})();
