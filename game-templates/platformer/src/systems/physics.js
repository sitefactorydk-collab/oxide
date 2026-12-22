// Rapier's world. The level adds fixed colliders; the player moves with a character controller.
// Physics runs in fixed steps, so jumps are the same height on every screen.
import RAPIER from "@dimforge/rapier3d-compat";
import { config } from "../config.js";

const fixed = [];
let left = 0;

/** Runs `step(dt)` once per physics step. */
export const onStep = (step) => fixed.push(step);

export async function init(game) {
  await RAPIER.init();
  game.RAPIER = RAPIER;
  game.world = new RAPIER.World({ x: 0, y: -config.player.gravity, z: 0 });
  game.world.timestep = config.physicsStep;
}

export function update(game, dt) {
  left += dt;
  while (left >= config.physicsStep) {
    left -= config.physicsStep;
    for (const step of fixed) step(config.physicsStep);
    game.world.step();
  }
}
