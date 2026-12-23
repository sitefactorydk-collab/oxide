import { useCallback, useEffect, useRef, useState } from "react";
import type { GameSession } from "@/bindings";
import { isViewerToHost, type HostToViewer, type ViewedModel } from "@/gameframe/viewer";
import { hasPicture, keepPicture, type Shown } from "./assetView";
import { GAME_FRAME_SANDBOX } from "./GameFrame";

/**
 * Shows a model turning, or two versions side by side, in a frame on the game's own origin
 * (`crates/oxide-agent/src/games/viewer/`), and makes the list's small pictures.
 */
export function AssetViewer({
  session,
  shown,
  wanted,
  onPicture,
}: {
  session: GameSession;
  shown: Shown[];
  /** Models that need a small picture. */
  wanted: Array<{ key: string; model: ViewedModel }>;
  onPicture: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  /** Of the viewer's page as it is loaded now; `null` until it answers. */
  const [nonce, setNonce] = useState<string | null>(null);
  const [problems, setProblems] = useState<Array<string | null>>([]);
  const asked = useRef(new Set<string>());
  const origin = new URL(session.baseUrl).origin;
  const changed = useRef(onPicture);
  useEffect(() => {
    changed.current = onPicture;
  }, [onPicture]);

  useEffect(() => {
    let current: string | null = null;
    const onMessage = (e: MessageEvent<unknown>) => {
      if (e.origin !== origin || !e.source || e.source !== frame.current?.contentWindow) return;
      const m = e.data;
      if (!isViewerToHost(m)) return;
      if (m.type === "hello") {
        current = crypto.randomUUID();
        asked.current.clear();
        setNonce(current);
        return;
      }
      if (m.nonce !== current) return;
      if (m.type === "shown") setProblems(m.problems);
      if (m.type === "thumb" && asked.current.has(m.key)) {
        keepPicture(m.key, m.data);
        changed.current();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin]);

  const send = useCallback(
    (m: HostToViewer) => frame.current?.contentWindow?.postMessage(m, origin),
    [origin],
  );
  const models = JSON.stringify(shown.map((s) => s.model));
  useEffect(() => {
    if (nonce === null) return;
    setProblems([]);
    send({
      source: "oxide-host",
      type: "show",
      nonce,
      models: JSON.parse(models) as ViewedModel[],
      background: frame.current ? getComputedStyle(frame.current).backgroundColor : "",
    });
  }, [nonce, models, send]);
  useEffect(() => {
    if (nonce === null) return;
    for (const { key, model } of wanted) {
      if (hasPicture(key) || asked.current.has(key)) continue;
      asked.current.add(key);
      send({ source: "oxide-host", type: "thumb", nonce, key, ...model });
    }
  }, [nonce, wanted, send]);

  return (
    <div className="relative flex min-h-0 flex-1">
      <iframe
        ref={frame}
        title="Model preview"
        src={`${session.baseUrl}__oxide/viewer.html`}
        sandbox={GAME_FRAME_SANDBOX}
        className="min-h-0 w-full flex-1 border-0 bg-sunken"
      />
      <div className="pointer-events-none absolute inset-0 flex">
        {shown.map((s, i) => (
          <div key={i} className="flex min-w-0 flex-1 flex-col items-center justify-end p-2">
            {problems[i] && (
              <p role="alert" className="mb-auto mt-auto px-4 text-center text-sm text-fg-muted">
                {problems[i]}
              </p>
            )}
            {s.label && (
              <span className="max-w-full truncate rounded-md bg-app px-2 py-1 text-sm text-fg">
                {s.label}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
