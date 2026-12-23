// Every number that shapes the game. Lengths are metres, times are seconds.
export const config = {
  /** The longest step one update may cover. */
  maxStep: 0.05,
  view: {
    background: 0x1b2026,
    fov: 45,
    maxPixelRatio: 2,
    skyLight: 1.2,
    sunLight: 2.2,
    shadowReach: 18,
  },
  camera: { height: 15, back: 9, follow: 6 },
  /** Solid things between these heights are in the way of a walking body. */
  map: { low: 0.1, high: 1.4 },
  player: {
    radius: 0.45,
    speed: 5.5,
    life: 100,
    color: 0x4f9dde,
    strike: { damage: 25, reach: 2, arc: 2.2, every: 0.4, push: 0.9 },
  },
  enemy: {
    radius: 0.45,
    speed: 3.1,
    life: 50,
    sight: 11,
    color: 0xc9503c,
    bite: { damage: 8, reach: 1.15, every: 0.8 },
  },
};
