// window.game, for the console and for tests. Nothing in the game itself uses these helpers.
import { blocked } from "./systems/map.js";
import { restart } from "./systems/rules.js";
import { toScreen } from "./view.js";

const round = (n) => Math.round(n * 100) / 100;

export function installDebug(game) {
  game.debug = {
    /** Where a point on the floor (or `y` above it) is on the page, in page pixels: [x, y]. */
    screen: (x, z, y = 0) => toScreen(game, x, y, z),
    /** The numbers worth watching, as plain data. */
    state: () => ({
      time: round(game.time),
      phase: game.phase,
      player: { x: round(game.player.x), z: round(game.player.z), life: game.player.life },
      enemies: game.enemies.map((e) => ({
        id: e.id,
        x: round(e.x),
        z: round(e.z),
        life: e.life,
        chasing: e.chasing,
      })),
    }),
    /** Puts the player somewhere, standing still. Says no inside a wall. */
    teleport(x, z) {
      if (blocked(x, z, 0.3)) return false;
      Object.assign(game.player, { x, z, target: null });
      return true;
    },
    restart: () => restart(game),
  };
  window.game = game;
}
