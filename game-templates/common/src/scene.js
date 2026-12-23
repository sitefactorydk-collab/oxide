// The level as data: what stands where is in a file in scenes/, not in code. This reads one and
// puts it into the world. ARCHITECTURE.md says what an entity can have.
import * as THREE from "three";
import { loadFiles, model } from "./assets.js";

/** Each is 1 m large with its middle at the entity's position; a plane lies flat. */
const SHAPES = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(0.5, 24, 16),
  cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 24),
  cone: new THREE.ConeGeometry(0.5, 1, 24),
  plane: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
};
const NO_COLOR = "#8a8f96";
const materials = new Map();

function material(color) {
  if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color }));
  return materials.get(color);
}

/** Its model or its shape. With neither it only marks a place. */
function look(entity) {
  if (entity.model) return model(entity.model).object;
  if (!entity.shape) return new THREE.Group();
  const shape = SHAPES[entity.shape];
  if (!shape) throw new Error(`"${entity.id}" has an unknown shape: ${entity.shape}`);
  const mesh = new THREE.Mesh(shape, material(entity.props?.color ?? NO_COLOR));
  mesh.castShadow = entity.shape !== "plane";
  mesh.receiveShadow = true;
  return mesh;
}

/** The box bodies stop at: its middle, half its size, and how it is turned. */
function boxAround(holder) {
  const turn = holder.quaternion.clone();
  const place = holder.position.clone();
  // Measured untwisted at 0, 0, 0, so a turned crate keeps its own box.
  holder.quaternion.identity();
  holder.position.set(0, 0, 0);
  const box = new THREE.Box3().setFromObject(holder);
  holder.quaternion.copy(turn);
  holder.position.copy(place);
  const center = box.getCenter(new THREE.Vector3()).applyQuaternion(turn).add(place);
  return { center, half: box.getSize(new THREE.Vector3()).multiplyScalar(0.5), turn };
}

/**
 * Loads a scene file with its models and adds it to the world. `game.entities` gets each entity
 * as it is in the file, with its `object` in the world and, when it is solid, its `box`.
 */
export async function loadScene(game, file) {
  const response = await fetch(file);
  if (!response.ok) throw new Error(`${file} couldn't be loaded (${response.status}).`);
  const { entities } = await response.json();
  await loadFiles(entities.flatMap((e) => e.model ?? []));
  const world = new THREE.Group();
  world.name = file;
  game.entities = entities.map((entity) => {
    const object = look(entity);
    object.name = entity.id;
    object.position.set(...(entity.position ?? [0, 0, 0]));
    object.rotation.set(...(entity.rotation ?? [0, 0, 0]).map(THREE.MathUtils.degToRad));
    object.scale.set(...(entity.scale ?? [1, 1, 1]));
    // Tells Oxide's Scene view which entity this is.
    object.userData.entity = { scene: file, id: entity.id };
    world.add(object);
    const box = entity.collider === "box" ? boxAround(object) : null;
    return { ...entity, object, box };
  });
  game.scene.add(world);
}

/** The entity with this id. */
export function entity(game, id) {
  const found = game.entities.find((e) => e.id === id);
  if (!found) throw new Error(`There is no entity "${id}" in the scene file.`);
  return found;
}

/** Every entity with this tag. */
export const tagged = (game, tag) => game.entities.filter((e) => e.tags?.includes(tag));

/** Says that `object`, made by the game's code, stands for an entity (a player, an enemy). */
export function standsFor(object, entity) {
  object.name = entity.id;
  object.userData.entity = entity.object.userData.entity;
}
