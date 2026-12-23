// Starts the game: the view, the models and the scene, then each system's init(), then the loop.
import { loadAll } from "./assets.js";
import { config } from "./config.js";
import { installDebug } from "./debug.js";
import * as input from "./input.js";
import { loadScene } from "./scene.js";
import { game } from "./state.js";
import { createView } from "./view.js";
import * as camera from "./systems/camera.js";
import * as hud from "./systems/hud.js";
import * as level from "./systems/level.js";
import * as physics from "./systems/physics.js";
import * as player from "./systems/player.js";
import * as rules from "./systems/rules.js";

/** In the order they run. Each has init(game) and, when it does something, update(game, dt). */
const systems = [input, physics, level, player, rules, camera, hud];

createView(game);
try {
  await loadAll();
  await loadScene(game, "scenes/level.json");
  for (const s of systems) await s.init?.(game);
} catch (e) {
  document.getElementById("message").textContent = "The game couldn't start.";
  throw e;
}
installDebug(game);

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  // After a pause (another tab, a breakpoint) the game goes on where it was.
  const dt = Math.min((now - last) / 1000, config.maxStep);
  last = now;
  if (dt <= 0) return;
  game.time += dt;
  for (const s of systems) s.update?.(game, dt);
  input.endUpdate();
  game.renderer.render(game.scene, game.camera);
}
requestAnimationFrame(frame);
