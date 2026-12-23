// Rapier's world. The level adds fixed colliders; the player moves with a character controller.
// The game's steps are all 1/60 s long, so jumps are the same height on every screen.
import RAPIER from "@dimforge/rapier3d-compat";
import { config } from "../config.js";

const fixed = [];

/** Runs `step(dt)` once per physics step. */
export const onStep = (step) => fixed.push(step);

export async function init(game) {
  await RAPIER.init();
  game.RAPIER = RAPIER;
  game.world = new RAPIER.World({ x: 0, y: -config.player.gravity, z: 0 });
}

export function update(game, dt) {
  game.world.timestep = dt;
  for (const step of fixed) step(dt);
  game.world.step();
}
