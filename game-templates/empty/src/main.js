// Starts the game: the view, the models and the scene, then each system's init(), then the steps.
// The runtime comes first, so a test's saves are in place before anything reads them.
import { createRuntime } from "oxide-game";
import { loadAll } from "./assets.js";
import { installDebug, testing } from "./debug.js";
import * as input from "./input.js";
import { loadScene } from "./scene.js";
import { game } from "./state.js";
import { createView } from "./view.js";
import * as camera from "./systems/camera.js";
import * as world from "./systems/world.js";

/** In the order they run. Each has init(game) and, when it does something, update(game, dt). */
const systems = [input, world, camera];

createView(game);
const runtime = createRuntime({
  state: game,
  async init() {
    for (const s of systems) await s.init?.(game);
    installDebug(game);
  },
  update(dt) {
    game.time += dt;
    for (const s of systems) s.update?.(game, dt);
    input.endUpdate();
  },
  render: () => game.renderer.render(game.scene, game.camera),
  // Everything that moves; it is drawn between two steps, so it looks smooth on every screen.
  smooth: () => [game.camera, game.cube],
  ...testing(game),
});
try {
  await loadAll();
  await loadScene(game, "scenes/level.json");
  await runtime.start();
} catch (e) {
  document.getElementById("message").textContent = "The game couldn't start.";
  throw e;
}
