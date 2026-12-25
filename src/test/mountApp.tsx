import * as Babel from "@babel/standalone";
import { configure, render } from "@testing-library/react";
import * as JSZip from "jszip";
import * as Lucide from "lucide-react";
import * as React from "react";
import * as ReactMarkdown from "react-markdown";
import * as RemarkGfm from "remark-gfm";
import { appComponent, loadApp } from "@/appframe/loader";
import * as sdk from "@/appframe/sdk";
import * as ui from "@/appframe/ui";
import type { Transform } from "@/frame/run";

// How long `waitFor` and `findBy…` wait. The usual second isn't enough for a whole app on a busy
// PC: a ZIP that came after 2 s failed its test, and then the next one, which got it.
configure({ asyncUtilTimeout: 5_000 });

const transform = ((Babel as { transform?: Transform }).transform ??
  (Babel as unknown as { default: { transform: Transform } }).default.transform) as Transform;

const esm = (ns: object) => ({
  ...ns,
  __esModule: true,
  default: (ns as { default?: unknown }).default ?? ns,
});

// jsdom's files can't be read as in a browser.
const readAs = (blob: Blob, how: "readAsText" | "readAsArrayBuffer") =>
  new Promise<never>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as never);
    r.onerror = () => reject(r.error ?? new Error("can't read the file"));
    r[how](blob);
  });
Blob.prototype.text ??= function (this: Blob) {
  return readAs(this, "readAsText");
};
Blob.prototype.arrayBuffer ??= function (this: Blob) {
  return readAs(this, "readAsArrayBuffer");
};

export interface AppCall {
  method: string;
  params: Record<string, unknown>;
}

/** Answers a call: a value, or a throw of `{ code, message }`. */
export type Answer = (
  params: Record<string, unknown>,
  o: { event: (e: unknown) => void; cancelled: Promise<void> },
) => unknown;

/**
 * A stand-in for Oxide's side of the SDK: the real SDK (and UI kit) run against it. Storage
 * works; other methods answer from `answers`.
 */
export function fakeHost(
  answers: Record<string, Answer> = {},
  stored: Record<string, unknown> = {},
) {
  const calls: AppCall[] = [];
  const store = new Map(Object.entries(stored));
  const cancels = new Map<string, () => void>();
  const all: Record<string, Answer> = {
    "app.info": () => ({ textModel: "strata/fake-model", vision: true }),
    "app.copy": () => null,
    "app.openSettings": () => null,
    "files.save": () => ({ path: "x" }),
    "storage.get": (p) => store.get(String(p.key)) ?? null,
    "storage.set": (p) => void store.set(String(p.key), structuredClone(p.value)),
    "storage.delete": (p) => void store.delete(String(p.key)),
    ...answers,
  };
  sdk.connect(
    (raw) => {
      const m = raw as { type: string; id: string } & AppCall;
      if (m.type === "cancel") {
        cancels.get(m.id)?.();
        return;
      }
      if (m.type !== "call") return;
      calls.push({ method: m.method, params: m.params });
      const cancelled = new Promise<void>((resolve) => cancels.set(m.id, resolve));
      const work = async () => {
        const answer = all[m.method];
        if (!answer) throw { code: "failed", message: `no answer for ${m.method}` };
        return answer(m.params, {
          event: (event) => sdk.deliver({ type: "event", id: m.id, event }),
          cancelled,
        });
      };
      void Promise.race([
        work(),
        cancelled.then(() => Promise.reject({ code: "cancelled", message: "Stopped." })),
      ]).then(
        (value) => sdk.deliver({ type: "result", id: m.id, ok: true, value: value ?? null }),
        (e: { code?: never; message?: string }) =>
          sdk.deliver({
            type: "result",
            id: m.id,
            ok: false,
            error: { code: e.code ?? "failed", message: e.message ?? String(e) },
          }),
      );
    },
    { id: "test", name: "Test", theme: "light" },
  );
  return {
    calls,
    store,
    of: (method: string) => calls.filter((c) => c.method === method).map((c) => c.params),
  };
}

/** Runs an app's files as the frame does, with the real SDK and UI kit (see `fakeHost`). */
export function mountApp(files: Record<string, string>) {
  const exports = loadApp(
    Object.entries(files).map(([path, content]) => ({ path, content })),
    "App.tsx",
    {
      transform,
      modules: {
        react: esm(React),
        "lucide-react": esm(Lucide),
        "react-markdown": esm(ReactMarkdown),
        "remark-gfm": esm(RemarkGfm),
        jszip: esm(JSZip),
        oxide: esm(sdk),
        "oxide/ui": esm(ui),
      },
    },
  );
  const App = appComponent(exports) as React.ComponentType;
  return render(<App />);
}
