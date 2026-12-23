// The level: colliders, the start and the goal of what the scene file placed. The game is played
// in the plane z = 0.
import * as THREE from "three";
import { config } from "../config.js";
import { tagged } from "../scene.js";

/** The one entity with this tag. */
function the(game, tag) {
  const [found] = tagged(game, tag);
  if (!found) throw new Error(`The scene file has no entity with the tag "${tag}".`);
  return found;
}

export function init(game) {
  const { RAPIER, world } = game;
  for (const { box } of game.entities) {
    if (!box) continue;
    const { center, half, turn } = box;
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
        .setTranslation(center.x, center.y, center.z)
        .setRotation(turn),
    );
  }
  const player = the(game, "player");
  const goal = the(game, "goal");
  const { color } = config.goal;
  const mesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.5),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4 }),
  );
  goal.object.add(mesh);
  game.start = { x: player.object.position.x, y: player.object.position.y, entity: player };
  game.goal = { id: "goal", x: goal.object.position.x, y: goal.object.position.y, mesh };
}

export function update(game, dt) {
  game.goal.mesh.rotation.y += config.goal.turnSpeed * dt;
}
