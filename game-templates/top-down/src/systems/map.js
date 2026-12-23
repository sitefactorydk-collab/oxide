// The map: what the scene file placed, and where a body may stand.
import * as THREE from "three";
import { config } from "../config.js";
import { entity, tagged } from "../scene.js";

/** The solid boxes in a walking body's way, seen from above. */
let solids = [];

const local = new THREE.Vector3();

/** How far x, z is from a box, and 0 inside it. */
function distance({ center, half, back }, x, z) {
  local.set(x - center.x, 0, z - center.z).applyQuaternion(back);
  return Math.hypot(
    Math.max(0, Math.abs(local.x) - half.x),
    Math.max(0, Math.abs(local.z) - half.z),
  );
}

/** Whether something round can't stand here. */
export const blocked = (x, z, radius) => solids.some((s) => distance(s, x, z) < radius);

/** Moves a body, sliding along walls. Returns whether it got anywhere. */
export function move(body, dx, dz, radius) {
  const { x, z } = body;
  if (!blocked(body.x + dx, body.z, radius)) body.x += dx;
  if (!blocked(body.x, body.z + dz, radius)) body.z += dz;
  return Math.hypot(body.x - x, body.z - z) > 1e-4;
}

/** Whether no wall stands between two points. */
export function clearLine(a, b) {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.25);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (blocked(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, 0.01)) return false;
  }
  return true;
}

export function init(game) {
  const { low, high } = config.map;
  solids = game.entities
    .filter(({ box }) => box && box.center.y - box.half.y < high && box.center.y + box.half.y > low)
    // Things turned around y keep their corners; ones that lean count as if they stood.
    .map(({ box }) => ({ ...box, back: box.turn.clone().invert() }));
  game.floor = entity(game, "floor").object;
  const at = ({ object }) => ({ x: object.position.x, z: object.position.z });
  const [player] = tagged(game, "player");
  if (!player) throw new Error('The scene file has no entity with the tag "player".');
  game.starts = {
    player: { ...at(player), entity: player },
    enemies: tagged(game, "enemy").map((e) => ({ ...at(e), entity: e })),
  };
}
