// The camera follows the player from the side. The sun follows too, for its shadows.
import { config } from "../config.js";

const { distance, height, follow } = config.camera;
const look = { x: 0, y: 0 };

export function init(game) {
  look.x = game.player.x;
  look.y = game.player.y;
  update(game, 0);
}

export function update(game, dt) {
  const t = 1 - Math.exp(-follow * dt);
  look.x += (game.player.x - look.x) * t;
  look.y += (Math.max(game.player.y, 0) - look.y) * t;
  game.camera.position.set(look.x, look.y + height, distance);
  game.camera.lookAt(look.x, look.y + 0.5, 0);
  game.sun.position.set(look.x + 8, look.y + 16, 10);
  game.sun.target.position.set(look.x, look.y, 0);
}
