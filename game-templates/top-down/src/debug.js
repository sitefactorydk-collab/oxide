// window.game, for the console and for tests. Nothing in the game itself uses these helpers.
import { config } from "./config.js";
import { blocked, clearLine } from "./systems/map.js";
import { swing } from "./systems/player.js";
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

/** What `oxideGame` can tell and ask the game (lib/oxide-game/GAME-RUNTIME.md). */
export const testing = (game) => ({
  commands: {
    walkTo: (x, z) => void (game.player.target = { x, z }),
    /** Turns the player towards an enemy and strikes. */
    strike(id) {
      const e = enemy(game, id);
      const p = game.player;
      p.facing = Math.atan2(e.x - p.x, e.z - p.z);
      if (p.strikeIn === 0) swing(game);
    },
    teleport: (x, z) => game.debug.teleport(x, z),
    restart: () => game.debug.restart(),
  },
  questions: {
    /** Whether no wall is between the player and an enemy. */
    sees: (id) => clearLine(game.player, enemy(game, id)),
  },
  entities: () => [game.player, ...game.enemies],
  walkable: (x, z) => !blocked(x, z, config.player.radius),
  bounds() {
    const { position: p, scale: s } = game.floor;
    return [p.x - s.x / 2, p.z - s.z / 2, p.x + s.x / 2, p.z + s.z / 2];
  },
});

function enemy(game, id) {
  const found = game.enemies.find((e) => e.id === id);
  if (!found) throw new Error(`No enemy "${id}". There are: ${game.enemies.map((e) => e.id)}`);
  return found;
}
