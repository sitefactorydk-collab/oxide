// Winning, losing and starting again.
import { wasPressed } from "../input.js";
import * as enemies from "./enemies.js";
import * as player from "./player.js";

export function restart(game) {
  game.phase = "playing";
  player.reset(game);
  enemies.reset(game);
}

export function update(game) {
  if (wasPressed("KeyR")) return restart(game);
  if (game.phase !== "playing") return;
  if (game.player.life <= 0) game.phase = "lost";
  else if (game.enemies.length === 0) game.phase = "won";
}
