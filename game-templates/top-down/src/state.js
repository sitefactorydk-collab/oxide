// The one state object. Systems read and change it; nothing else holds game state.
export const game = {
  /** Seconds played. */
  time: 0,
  /** "playing", "won" or "lost". */
  phase: "playing",
  /** { x, z, facing, life, target, strikeIn, swing, mesh } */
  player: null,
  /** Each { id, x, z, life, biteIn, chasing, mesh } */
  enemies: [],
  /** Where the map starts the player and the enemies: { player: {x, z}, enemies: [{x, z}] } */
  starts: null,
  // Filled in by view.js.
  renderer: null,
  scene: null,
  camera: null,
  sun: null,
};
