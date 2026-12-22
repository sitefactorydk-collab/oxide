// The one state object. Systems read and change it; nothing else holds game state.
export const game = {
  /** Seconds played. */
  time: 0,
  /** "playing" or "won". */
  phase: "playing",
  falls: 0,
  /** { x, y, vx, vy, facing, grounded, coyote, buffer, mesh, collider } */
  player: null,
  /** { x, y } */
  start: null,
  /** { x, y, mesh } */
  goal: null,
  /** Rapier's module and world (physics.js). */
  RAPIER: null,
  world: null,
  // Filled in by view.js.
  renderer: null,
  scene: null,
  camera: null,
  sun: null,
};
