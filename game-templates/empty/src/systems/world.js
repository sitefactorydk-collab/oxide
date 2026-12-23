// The scene file has the ground and a cube. The cube turns: something to see until the game has
// more.
import { config } from "../config.js";
import { entity } from "../scene.js";

export function init(game) {
  game.cube = entity(game, "cube").object;
}

export function update(game, dt) {
  game.cube.rotation.y += config.cube.turnSpeed * dt;
}
