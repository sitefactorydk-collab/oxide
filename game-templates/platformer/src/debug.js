// window.game, for the console and for tests. Nothing in the game itself uses these helpers.
import { place } from "./systems/player.js";
import { restart } from "./systems/rules.js";
import { toScreen } from "./view.js";

const round = (n) => Math.round(n * 100) / 100;

export function installDebug(game) {
  game.debug = {
    /** Where a point of the level is on the page, in page pixels: [x, y]. */
    screen: (x, y, z = 0) => toScreen(game, x, y, z),
    /** The numbers worth watching, as plain data. `y` is the player's middle. */
    state: () => {
      const { x, y, vx, vy, grounded } = game.player;
      return {
        time: round(game.time),
        phase: game.phase,
        falls: game.falls,
        player: { x: round(x), y: round(y), vx: round(vx), vy: round(vy), grounded },
      };
    },
    /** Puts the player's middle somewhere, standing still. */
    teleport: (x, y) => place(game, x, y),
    restart: () => restart(game),
  };
  window.game = game;
}
