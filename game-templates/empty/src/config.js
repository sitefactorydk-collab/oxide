// Every number that shapes the game. Lengths are metres, times are seconds.
export const config = {
  /** The longest step one update may cover. */
  maxStep: 0.05,
  view: {
    background: 0x9fc4d8,
    fov: 50,
    maxPixelRatio: 2,
    skyLight: 1.6,
    sunLight: 2.4,
    shadowReach: 15,
  },
  ground: { size: 40, color: 0x7c9a6d },
  cube: { size: 1.5, color: 0xd98b4a, turnSpeed: 0.8 },
};
