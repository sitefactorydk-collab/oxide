// The ground and a turning cube: something to see until the game has more.
import * as THREE from "three";
import { config } from "../config.js";

export function init(game) {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(config.ground.size, config.ground.size),
    new THREE.MeshStandardMaterial({ color: config.ground.color }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;

  const { size, color } = config.cube;
  game.cube = new THREE.Mesh(
    new THREE.BoxGeometry(size, size, size),
    new THREE.MeshStandardMaterial({ color }),
  );
  game.cube.position.y = size / 2;
  game.cube.castShadow = true;
  game.scene.add(ground, game.cube);
}

export function update(game, dt) {
  game.cube.rotation.y += config.cube.turnSpeed * dt;
}
