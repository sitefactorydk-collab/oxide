// Models. The ones a scene file names are loaded with it; list the others here (those the code
// places: a character, a projectile). All of them are loaded before any system's init() runs,
// so a system can always count on its model being there.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";

/** name → file, e.g. `hero: "assets/models/hero.glb"`. */
const MODELS = {};

const loader = new GLTFLoader();
/** file → the loaded model */
const loaded = new Map();

/** Loads every model in MODELS. A missing file stops the game with a clear error. */
export const loadAll = () => loadFiles(Object.values(MODELS));

/** Loads model files by their path; one that is there already isn't loaded again. */
export async function loadFiles(files) {
  await Promise.all(
    [...new Set(files)].map(async (file) => {
      if (loaded.has(file)) return;
      try {
        loaded.set(file, await loader.loadAsync(file));
      } catch (e) {
        throw new Error(`The model ${file} couldn't be loaded: ${e.message ?? e}`);
      }
    }),
  );
}

/** A new copy of a model, by its name in MODELS or its file, with its animation clips. */
export function model(name) {
  const file = MODELS[name] ?? name;
  const gltf = loaded.get(file);
  if (!gltf) throw new Error(`There is no model "${name}" in MODELS (src/assets.js).`);
  const object = clone(gltf.scene);
  object.userData.file = file;
  object.traverse((o) => {
    if (o.isMesh) o.castShadow = o.receiveShadow = true;
  });
  return { object, clips: gltf.animations };
}

/**
 * A copy of a model as a character `height` metres tall, whatever size it was made: its feet are
 * at the object's position and its front is +z. Place and turn the object; don't scale it.
 */
export function character(name, height) {
  const { object, clips } = model(name);
  const box = new THREE.Box3().setFromObject(object);
  const scale = height / (box.max.y - box.min.y);
  object.scale.multiplyScalar(scale);
  object.position.y = -box.min.y * scale;
  const holder = new THREE.Group();
  holder.add(object);
  return { object: holder, clips };
}
