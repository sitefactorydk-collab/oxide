import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { isGameToHost } from "./protocol";

const APP = "http://tauri.localhost";
const built = () =>
  readFileSync("crates/oxide-agent/src/games/bridge.js", "utf8").replace(/\r\n/g, "\n");

// The preview server compiles bridge.js in: after changing bridge.ts, run `npm run game-bridge`.
// (esbuild doesn't run under jsdom, so the build runs in a process of its own.)
it("bridge.js matches bridge.ts", () => {
  const args = ["scripts/build-game-bridge.mjs", "--print"];
  expect(built()).toBe(execFileSync(process.execPath, args, { encoding: "utf8" }));
}, 60_000);

const undo: Array<() => void> = [];
afterEach(() => {
  for (const f of undo.splice(0)) f();
});

/** Runs the built bridge as a page framed by `parentOrigin` would. */
function run(parentOrigin: string | undefined) {
  const originals = { ...console };
  undo.push(() => Object.assign(console, originals));
  for (const k of ["error", "warn", "info", "log", "debug"] as const) console[k] = () => {};
  const posted: Array<{ data: Record<string, unknown>; to: string }> = [];
  const host = {
    postMessage: (data: Record<string, unknown>, to: string) => posted.push({ data, to }),
  };
  const page = new Proxy(window, {
    get(target, key) {
      if (key === "parent") return parentOrigin === undefined ? page : host;
      if (key === "location") {
        return {
          href: "http://g-1.localhost:47861/",
          origin: "http://g-1.localhost:47861",
          ancestorOrigins: [parentOrigin],
        };
      }
      const v = Reflect.get(target, key, target) as unknown;
      return typeof v === "function" && !/^[A-Z]/.test(String(key)) ? v.bind(target) : v;
    },
  });
  const listen = vi.spyOn(window, "addEventListener");
  new Function("window", "__OXIDE_APP_ORIGINS__", built())(page, [APP]);
  for (const [type, f, o] of listen.mock.calls) {
    undo.push(() => window.removeEventListener(type, f as EventListener, o));
  }
  listen.mockRestore();
  const tell = (data: object, from: { source?: unknown; origin?: string } = {}) => {
    const e = new MessageEvent("message", {
      data: { source: "oxide-host", ...data },
      origin: from.origin ?? APP,
    });
    Object.defineProperty(e, "source", { value: "source" in from ? from.source : host });
    window.dispatchEvent(e);
  };
  return { posted, tell };
}

it("does nothing in a tab of its own or in a stranger's page", () => {
  expect(run(undefined).posted).toEqual([]);
  expect(run("http://evil.example").posted).toEqual([]);
});

it("talks only after Oxide's own window connected it, and carries its nonce", async () => {
  const { posted, tell } = run(APP);
  expect(posted).toEqual([{ data: { source: "oxide-game", type: "hello" }, to: APP }]);
  console.warn("hp %d of %s", 7, "ten", { x: 1, deep: { y: [1, 2] } });
  window.dispatchEvent(
    new ErrorEvent("error", {
      message: "Uncaught SyntaxError: x",
      filename: "http://g-1.localhost:47861/src/main.js?v=2",
      lineno: 12,
      colno: 5,
    }),
  );
  await new Promise((r) => setTimeout(r, 150));
  // Kept back until connected; others can't connect it.
  tell({ type: "connect", nonce: "bad" }, { origin: "http://evil.example" });
  tell({ type: "connect", nonce: "bad" }, { source: window });
  expect(posted).toHaveLength(1);

  tell({ type: "connect", nonce: "n1" });
  const log = posted[1]?.data;
  expect(posted[1]?.to).toBe(APP);
  expect(isGameToHost(log)).toBe(true);
  expect(log).toMatchObject({
    type: "log",
    nonce: "n1",
    dropped: 0,
    entries: [
      { level: "warn", text: "hp 7 of ten {x: 1, deep: {y: […]}}" },
      { level: "error", text: "Uncaught SyntaxError: x", at: "src/main.js:12:5" },
    ],
  });
});

it("caps what a noisy game sends, and keeps its errors", async () => {
  const { posted, tell } = run(APP);
  tell({ type: "connect", nonce: "n" });
  for (let i = 0; i < 300; i++) console.debug("tick", i);
  console.error("x".repeat(9000));
  await new Promise((r) => setTimeout(r, 150));
  const log = posted[1]?.data as { entries: Array<{ level: string; text: string }> };
  expect(isGameToHost(log)).toBe(true);
  expect(log.entries).toHaveLength(100);
  expect(log.entries.at(-1)?.level).toBe("error");
  expect(log.entries.at(-1)?.text).toHaveLength(4000);
  expect(log).toMatchObject({ dropped: 201 });
});

it("answers a request for a picture only with the right nonce", async () => {
  const { posted, tell } = run(APP);
  tell({ type: "connect", nonce: "n" });
  tell({ type: "capture", nonce: "old", id: 1, maxSide: 640 });
  tell({ type: "capture", nonce: "n", id: 2, maxSide: 640 });
  await vi.waitFor(() => expect(posted).toHaveLength(2));
  expect(posted[1]?.data).toEqual({
    source: "oxide-game",
    type: "picture",
    nonce: "n",
    id: 2,
    data: null,
    problem: "The page has no canvas.",
  });
});
