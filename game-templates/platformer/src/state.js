// The one state object. Systems read and change it; nothing else holds game state.
export const game = {
  /** Seconds played. */
  time: 0,
  /** "playing" or "won". */
  phase: "playing",
  falls: 0,
  /** { id, x, y, vx, vy, facing, grounded, coyote, buffer, mesh, collider } */
  player: null,
  /** { x, y, entity } */
  start: null,
  /** { id, x, y, mesh } */
  goal: null,
  /** Rapier's module and world (physics.js). */
  RAPIER: null,
  world: null,
  /** What the scene file placed (scene.js): each as in the file, with its `object`. */
  entities: [],
  // Filled in by view.js.
  renderer: null,
  scene: null,
  camera: null,
  sun: null,
};
