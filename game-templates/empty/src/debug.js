// window.game, for the console and for tests. Nothing in the game itself uses these helpers.
import { toScreen } from "./view.js";

export function installDebug(game) {
  game.debug = {
    /** Where a world point is on the page, in page pixels: [x, y]. */
    screen: (x, y, z) => toScreen(game, x, y, z),
    /** The numbers worth watching, as plain data. */
    state: () => ({ time: game.time, turn: game.cube.rotation.y, camera: game.camera.position }),
  };
  window.game = game;
}

/** What `oxideGame` can tell and ask the game (lib/oxide-game/GAME-RUNTIME.md). */
export const testing = (game) => ({
  commands: {
    /** Turns the cube to an angle in degrees. */
    turn: (degrees) => void (game.cube.rotation.y = (degrees * Math.PI) / 180),
  },
  questions: {
    /** How far the cube is turned, in degrees. */
    turned: () => (game.cube.rotation.y * 180) / Math.PI,
  },
});
