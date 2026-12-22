// The level: platforms, the start and the goal. The game is played in the plane z = 0.
import * as THREE from "three";
import { config } from "../config.js";

/** Each platform: its middle x, the height of its top, its width and its thickness. */
const PLATFORMS = [
  { x: 0, top: 0, width: 12, height: 1 },
  { x: 10.5, top: 1.5, width: 4, height: 0.6 },
  { x: 17, top: 3, width: 4, height: 0.6 },
  { x: 23, top: 1, width: 3, height: 0.6 },
  { x: 29, top: 2.5, width: 4, height: 0.6 },
  { x: 38, top: 2.5, width: 8, height: 1 },
];
const START = { x: -3, y: 1 };
const GOAL = { x: 40, y: 2.5 };

export function init(game) {
  const { RAPIER, world, scene } = game;
  const { depth, platform, goal } = config.level;
  const material = new THREE.MeshStandardMaterial({ color: platform });
  for (const p of PLATFORMS) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(p.width, p.height, depth), material);
    mesh.position.set(p.x, p.top - p.height / 2, 0);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(p.width / 2, p.height / 2, depth / 2).setTranslation(
        p.x,
        p.top - p.height / 2,
        0,
      ),
    );
  }
  const mesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.5),
    new THREE.MeshStandardMaterial({ color: goal, emissive: goal, emissiveIntensity: 0.4 }),
  );
  mesh.position.set(GOAL.x, GOAL.y + 1, 0);
  scene.add(mesh);
  game.start = START;
  game.goal = { x: GOAL.x, y: GOAL.y + 1, mesh };
}

export function update(game, dt) {
  game.goal.mesh.rotation.y += 2 * dt;
}
