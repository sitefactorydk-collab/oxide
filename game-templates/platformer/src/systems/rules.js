// Falling, reaching the goal and starting again.
import { note } from "oxide-game";
import { config } from "../config.js";
import { wasPressed } from "../input.js";
import { place } from "./player.js";

const toStart = (game) => place(game, game.start.x, game.start.y);

export function restart(game) {
  game.phase = "playing";
  game.falls = 0;
  toStart(game);
}

export function update(game) {
  if (wasPressed("KeyR")) return restart(game);
  const { player, goal } = game;
  if (player.y < config.bottom) {
    game.falls += 1;
    note("fall", { x: player.x, falls: game.falls });
    toStart(game);
  }
  if (
    game.phase === "playing" &&
    Math.hypot(player.x - goal.x, player.y - goal.y) < config.goal.reach
  ) {
    game.phase = "won";
    note("won", { time: game.time });
  }
}
