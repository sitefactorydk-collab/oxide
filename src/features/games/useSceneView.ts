import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { SceneEntityRef, SceneNode, SceneObject } from "@/gameframe/protocol";
import type { GameLink } from "./GameFrame";
import { findAgain, type Again } from "./sceneTree";

/** How often the tree and the selected object are read again while they are shown. */
const EVERY_MS = 1_500;

export interface SceneView {
  /** `null`: not read yet. */
  nodes: SceneNode[] | null;
  /** Why there is no tree. */
  problem: string | null;
  selected: SceneObject | null;
  select: (id: number) => void;
  clear: () => void;
  /** Selects an entity as soon as it is in the running game (it may load first). */
  selectEntity: (entity: SceneEntityRef) => void;
  picking: boolean;
  setPicking: (on: boolean) => void;
  /** What the game's frame reports. */
  onStart: () => void;
  onDrawn: () => void;
  onPicked: (object: SceneObject | null) => void;
}

/**
 * The scene of the running game (Phase 51b): its tree and the object selected in it, read while
 * the Scene view is shown (`active`). A selection survives the game being loaded again.
 */
export function useSceneView(link: RefObject<GameLink | null>, active: boolean): SceneView {
  const [nodes, setNodes] = useState<SceneNode[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [selected, setSelected] = useState<SceneObject | null>(null);
  const [picking, setPicking] = useState(false);
  /** Counts page loads that got to draw. */
  const [run, setRun] = useState(0);
  const current = useRef<SceneObject | null>(null);
  const again = useRef<Again | null>(null);

  const show = useCallback((o: SceneObject | null) => {
    current.current = o;
    setSelected(o);
  }, []);
  const select = useCallback(
    async (id: number) => {
      again.current = null;
      const found = await link.current?.select(id);
      if (found) show(found);
    },
    [link, show],
  );
  const clear = useCallback(() => {
    again.current = null;
    show(null);
    void link.current?.select(null);
  }, [link, show]);

  const read = useCallback(async () => {
    const answer = await link.current?.scene();
    // It is loading, or stuck: what is shown stays.
    if (!answer) return;
    setNodes(answer.nodes);
    setProblem(answer.problem ?? null);
    const was = again.current;
    if (was) {
      const found = findAgain(answer.nodes, was);
      if (found) await select(found.id);
      return;
    }
    const now = current.current;
    if (!now) return;
    const fresh = await link.current?.select(now.id);
    // Something else may have been selected meanwhile.
    if (current.current?.id === now.id) show(fresh ?? null);
  }, [link, select, show]);

  useEffect(() => {
    if (!active) return;
    let left = false;
    let timer: number | undefined;
    const loop = async () => {
      await read();
      if (!left) timer = window.setTimeout(() => void loop(), EVERY_MS);
    };
    void loop();
    return () => {
      left = true;
      window.clearTimeout(timer);
    };
  }, [active, run, read]);

  // Out of sight the game is only played: no box, no picking. The selection comes back.
  useEffect(() => {
    if (!active) return;
    const l = link;
    return () => {
      if (current.current) again.current = current.current;
      show(null);
      setPicking(false);
      void l.current?.select(null);
    };
  }, [active, link, show]);

  useEffect(() => {
    link.current?.pick(picking && active);
  }, [picking, active, run, link]);

  const onStart = useCallback(() => {
    if (current.current) again.current = current.current;
    show(null);
    setNodes(null);
    setProblem(null);
  }, [show]);
  const onDrawn = useCallback(() => setRun((n) => n + 1), []);
  const onPicked = useCallback(
    (o: SceneObject | null) => {
      again.current = null;
      show(o);
    },
    [show],
  );
  const selectEntity = useCallback((entity: SceneEntityRef) => {
    again.current = { name: entity.id, type: "", entity };
  }, []);

  return useMemo(
    () => ({
      nodes,
      problem,
      selected,
      select: (id: number) => void select(id),
      clear,
      selectEntity,
      picking,
      setPicking,
      onStart,
      onDrawn,
      onPicked,
    }),
    [nodes, problem, selected, select, clear, selectEntity, picking, onStart, onDrawn, onPicked],
  );
}
