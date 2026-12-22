// The camera looks down at the player and follows softly. The sun follows too, for its shadows.
import { config } from "../config.js";

const { height, back, follow } = config.camera;
const look = { x: 0, z: 0 };

export function init(game) {
  look.x = game.player.x;
  look.z = game.player.z;
  update(game, 0);
}

export function update(game, dt) {
  const t = 1 - Math.exp(-follow * dt);
  look.x += (game.player.x - look.x) * t;
  look.z += (game.player.z - look.z) * t;
  game.camera.position.set(look.x, height, look.z + back);
  game.camera.lookAt(look.x, 0, look.z);
  game.sun.position.set(look.x + 8, 16, look.z + 10);
  game.sun.target.position.set(look.x, 0, look.z);
}
