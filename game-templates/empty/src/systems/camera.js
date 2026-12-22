// A camera to look around with. Replace it once the game has something to follow.
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

let controls;

export function init(game) {
  game.camera.position.set(5, 4, 7);
  controls = new OrbitControls(game.camera, game.renderer.domElement);
  controls.target.set(0, 0.75, 0);
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  controls.enableDamping = true;
}

export function update(game, dt) {
  controls.update(dt);
}
