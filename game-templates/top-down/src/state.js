// The one state object. Systems read and change it; nothing else holds game state.
export const game = {
  /** Seconds played. */
  time: 0,
  /** "playing", "won" or "lost". */
  phase: "playing",
  /** { id, x, z, facing, life, target, strikeIn, swing, mesh } */
  player: null,
  /** Each { id, x, z, life, biteIn, chasing, mesh } */
  enemies: [],
  /** Where the scene starts them: { player: {x, z, entity}, enemies: [{x, z, entity}] } */
  starts: null,
  /** What the scene file placed (scene.js): each as in the file, with its `object`. */
  entities: [],
  // Filled in by view.js.
  renderer: null,
  scene: null,
  camera: null,
  sun: null,
};
