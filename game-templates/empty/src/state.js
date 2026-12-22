// The one state object. Systems read and change it; nothing else holds game state.
export const game = {
  /** Seconds played. */
  time: 0,
  cube: null,
  // Filled in by view.js.
  renderer: null,
  scene: null,
  camera: null,
  sun: null,
};
