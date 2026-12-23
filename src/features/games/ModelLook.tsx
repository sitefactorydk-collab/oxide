import { useCallback, useEffect, useRef, useState } from "react";
import { commands, events, type GameModelRequest, type GameSession } from "@/bindings";
import { isViewerToHost, type HostToViewer } from "@/gameframe/viewer";
import { assetUrl } from "./assetView";
import { GAME_FRAME_SANDBOX } from "./GameFrame";

/** How long one picture may take; the AI then gets the model's numbers alone. */
const PATIENCE_MS = 10_000;

/**
 * Makes the pictures the AI gets of a model it just made (`events.gameModelRequest`): the same
 * page as the Assets view, out of sight, there only while a picture is being made.
 */
export function ModelLook({ session }: { session: GameSession }) {
  const [asked, setAsked] = useState<GameModelRequest[]>([]);
  const current = asked[0];
  const id = session.game.id;

  useEffect(() => {
    let closed = false;
    let stop: (() => void) | undefined;
    void events.gameModelRequest
      .listen(({ payload }) => {
        if (payload.gameId === id) setAsked((all) => [...all, payload]);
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

  const answer = useCallback((request: GameModelRequest, picture: string | null) => {
    void commands.answerGameModel(request.requestId, picture).catch(() => {});
    setAsked((all) => all.filter((r) => r !== request));
  }, []);

  return (
    current && <Look key={current.requestId} session={session} request={current} onDone={answer} />
  );
}

function Look({
  session,
  request,
  onDone,
}: {
  session: GameSession;
  request: GameModelRequest;
  onDone: (request: GameModelRequest, picture: string | null) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const origin = new URL(session.baseUrl).origin;
    const nonce = crypto.randomUUID();
    const onMessage = (e: MessageEvent<unknown>) => {
      const page = frame.current?.contentWindow;
      if (e.origin !== origin || !page || e.source !== page || !isViewerToHost(e.data)) return;
      const m = e.data;
      if (m.type === "hello") {
        const ask: HostToViewer = {
          source: "oxide-host",
          type: "look",
          nonce,
          ...assetUrl(session, request.path, request.modifiedAt),
        };
        page.postMessage(ask, origin);
      }
      if (m.type === "looked" && m.nonce === nonce) onDone(request, m.data);
    };
    window.addEventListener("message", onMessage);
    const late = setTimeout(() => onDone(request, null), PATIENCE_MS);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(late);
    };
  }, [session, request, onDone]);

  return (
    <iframe
      ref={frame}
      title="Model picture"
      aria-hidden
      tabIndex={-1}
      src={`${session.baseUrl}__oxide/viewer.html`}
      sandbox={GAME_FRAME_SANDBOX}
      className="pointer-events-none absolute size-px opacity-0"
    />
  );
}
