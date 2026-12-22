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
