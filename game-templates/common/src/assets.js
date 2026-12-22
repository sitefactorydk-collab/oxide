// Models. List them here; all of them are loaded before any system's init() runs, so a system
// can always count on its model being there.
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";

/** name → file, e.g. `barrel: "assets/models/barrel.glb"`. */
const MODELS = {};

const loaded = new Map();

/** Loads every model in MODELS. A missing file stops the game with a clear error. */
export async function loadAll() {
  const loader = new GLTFLoader();
  await Promise.all(
    Object.entries(MODELS).map(async ([name, file]) => {
      try {
        loaded.set(name, await loader.loadAsync(file));
      } catch (e) {
        throw new Error(`The model "${name}" (${file}) couldn't be loaded: ${e.message ?? e}`);
      }
    }),
  );
}

/** A new copy of a model, with its animation clips. */
export function model(name) {
  const gltf = loaded.get(name);
  if (!gltf) throw new Error(`There is no model "${name}" in MODELS (src/assets.js).`);
  const object = clone(gltf.scene);
  object.traverse((o) => {
    if (o.isMesh) o.castShadow = o.receiveShadow = true;
  });
  return { object, clips: gltf.animations };
}
