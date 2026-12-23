// window.game, for the console and for tests. Nothing in the game itself uses these helpers.
import { hold, press } from "./input.js";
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

/** What `oxideGame` can tell and ask the game (lib/oxide-game/GAME-RUNTIME.md). */
export const testing = (game) => ({
  commands: {
    /** Runs to the right (1), to the left (-1) or stops (0), as the keys do. */
    run(way) {
      hold("KeyD", way > 0);
      hold("KeyA", way < 0);
    },
    jump: () => press("Space"),
    teleport: (x, y) => place(game, x, y),
    restart: () => restart(game),
  },
  questions: {
    /** How far the player is from the goal. */
    toGoal: () => Math.hypot(game.goal.x - game.player.x, game.goal.y - game.player.y),
  },
  entities: () => [game.player, game.goal],
});
