// Every number that shapes the game. Lengths are metres, times are seconds.
export const config = {
  /** The longest step one update may cover. */
  maxStep: 0.05,
  /** Physics runs in fixed steps, however fast the screen is. */
  physicsStep: 1 / 60,
  view: {
    background: 0xa9cfe6,
    fov: 45,
    maxPixelRatio: 2,
    skyLight: 1.6,
    sunLight: 2.4,
    shadowReach: 20,
  },
  camera: { distance: 17, height: 2.5, follow: 5 },
  level: { depth: 3, platform: 0x6f8f5a, goal: 0xf2c14e },
  player: {
    radius: 0.4,
    /** Half the height of the straight part of the capsule. */
    halfHeight: 0.45,
    color: 0xd9573f,
    speed: 7,
    /** How fast it reaches that speed, on the ground and in the air. */
    grip: 60,
    airGrip: 32,
    gravity: 32,
    /** Upward speed of a jump: height = jump² / (2 · gravity), about 3 m. */
    jump: 13.8,
    maxFall: 24,
    /** A jump still counts this long after walking off an edge… */
    coyote: 0.1,
    /** …and when pressed this long before landing. */
    buffer: 0.12,
  },
  /** Falling below this height is a fall out of the level. */
  bottom: -8,
};
