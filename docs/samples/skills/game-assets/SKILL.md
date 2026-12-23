---
name: game-assets
description: Makes and places 3D game assets with Blender. Use for every request to add, make, model, change or place a 3D object or prop in a game (a crate, barrel, tree, rock, character), and before running any Blender script. Builds the asset through the MCP for Blender server and loads it as a GLB into three.js or PlayCanvas.
license: MIT
---

# Game assets

Blender builds the asset, a GLB carries it, the game loads it, and a playtest proves it works.
The Blender tools come from the user's MCP for Blender server (in Oxide named like
`blender__execute_blender_code`, `blender__look`, `blender__get_scene_info`). If they are
missing, say the server isn't connected and stop; don't fake the asset with code-only geometry
unless the user asks for that.

## 1. Look before you build

- **Find the game's engine in the code, not the folder name.** A folder called `ThreeJS` can hold
  a PlayCanvas game. three.js: an import map or `import * as THREE from 'three'`. PlayCanvas: a
  `playcanvas` script tag and `new pc.Application`. Read how the level is built, how collision
  works (often a list of boxes checked by position and scale), and where assets already live.
- **Put models in the game's asset folder,** or `assets/models/` next to the game's `index.html`
  if it has none. The path must be inside a folder shared with this chat.
- **Check Blender** with `blender__get_scene_info`. If the scene holds the user's own work and
  isn't saved, ask them to save it before you run any script.

## 2. Never damage the user's Blender scene

- **Never delete objects you didn't create.** No "clean the scene" loops over `bpy.data.objects`.
- Build every asset in its own collection, `asset_<name>` (e.g. `asset_crate`). To rebuild,
  delete only the objects in that collection.
- Don't add cameras or lights to the user's scene; `blender__look` frames the view itself.
- With `BLENDER_MCP_SAFE_MODE` on, scripts may import only `bpy`, `bmesh`, `mathutils` and pure
  stdlib modules: no `os`, `open`, `subprocess`. Write scripts that way from the start. The glTF
  exporter is allowed and creates missing folders itself.

```python
import bpy
NAME = "Crate"
coll = bpy.data.collections.get("asset_crate") or bpy.data.collections.new("asset_crate")
if coll.name not in bpy.context.scene.collection.children:
    bpy.context.scene.collection.children.link(coll)
for o in list(coll.objects):            # only this asset's old objects
    bpy.data.objects.remove(o, do_unlink=True)
```

## 3. Build it game-ready

- **Units and axes:** 1 Blender unit = 1 m. Blender is Z-up; the exporter turns it into glTF's
  Y-up (`export_yup=True`). Model at real size.
- **Front:** everything with a front (a character, an animal, a vehicle, a door) faces **−Y** in
  Blender: face, chest and toes towards −Y, back towards +Y. The export turns that into **+z** in
  the game, which is glTF's front. Facing +Y is the usual mistake: the character then walks
  backwards.
- **Primitives:** `bpy.ops.mesh.primitive_cube_add(size=1.0, location=...)` takes one number;
  set `obj.scale = (x, y, z)` afterwards. Link new objects into the asset's collection.
- **Low poly:** props 100–1,000 triangles, characters 1,000–5,000, unless the user asks for more.
- **One object per asset:** join the parts, then name the object **and** its mesh
  (`obj.name = obj.data.name = NAME`); a joined mesh keeps the first part's name ("Cube") otherwise.
- **Origin** at the bottom centre for things that stand on the ground (cursor to the base point,
  `origin_set(type='ORIGIN_CURSOR')`), then apply all transforms
  (`transform_apply(location=True, rotation=True, scale=True)`).
- **Size:** decide the height in metres before you model, and check the printed box against it. If
  you resize later (`obj.scale = …`), run `transform_apply` with that scale still set, before you
  export. Never set `obj.scale` back to 1 by hand: that undoes the resize.
- **Materials:** Principled BSDF with Base Color and Roughness, one material per surface type.
  Textures are embedded in the GLB. Poly Haven textures at 1k or 2k only (larger ones freeze Blender).
- Print the triangle count and bounding box at the end of the script, and read them.

## 4. Check it in Blender

Call `blender__look` from two or three angles. Fix what looks wrong before exporting: a plain box
where planks should be, parts floating or sunk, wrong proportions.

For anything with a front, look once from the front, with the camera on the −Y side: you must see
the face. If you see its back, turn the model 180° around Z and apply the rotation before you
export.

## 5. Export

Select only the asset and export one GLB per asset:

```python
obj = bpy.data.objects[NAME]
bpy.ops.object.select_all(action='DESELECT')
obj.select_set(True)
bpy.context.view_layer.objects.active = obj
bpy.ops.export_scene.gltf(
    filepath=r"C:\path\to\game\assets\models\crate.glb",
    export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
)
```

Don't turn on Draco compression unless the game already sets up a Draco decoder. Confirm the
file exists and note its size with `list_dir`.

In a game's chat Oxide answers the export with the size the game loads and a picture: left from
the front, right from the side. **Look at it before you write code.** A character's face must be in
the left half, and it must look to the right in the right half. If you see its back, it is the
wrong way around: turn it 180° around Z in Blender, apply the rotation, export again, and look
again. Use the size it gives; don't measure the parts again in the game.

## 6. Load it in the game

**If the game keeps its level as data** (`scenes/*.json`, and you have `scene_edit`), place copies
there and write no code: `{"op": "add", "id": "crate-1", "model": "assets/models/crate.glb",
"position": [x, groundTop, z], "collider": "box"}`. The game loads the model and makes the
collider. If the user said they place it themselves, stop after the export and the report.

Otherwise load the file once and place as many copies as needed. With a bottom-centre origin, the
asset's y is the top of the surface it stands on.

**three.js** (the import map needs `"three/addons/": ".../three@<version>/examples/jsm/"`):

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
new GLTFLoader().load('assets/models/crate.glb', (gltf) => {
  gltf.scene.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
  const crate = gltf.scene.clone();
  crate.position.set(x, groundTop, z);
  scene.add(crate);
}, undefined, (err) => console.error('crate.glb failed', err));
```

**PlayCanvas** (no plugin; GLBs load as container assets):

```js
app.assets.loadFromUrl('assets/models/crate.glb', 'container', (err, asset) => {
  if (err) { console.error('crate.glb failed', err); return; }
  const crate = asset.resource.instantiateRenderEntity({ castShadows: true, receiveShadows: true });
  crate.setPosition(x, groundTop, z);
  app.root.addChild(crate);
});
```

**The size of a character.** If the game has `character(name, height)` (in `src/assets.js`), use
it: it makes the model exactly that tall with its feet at the object's position. Otherwise measure
the whole loaded model once (`new THREE.Box3().setFromObject(gltf.scene)`) and scale by
`height / size.y`. Scale in one place only: in Blender or in the code, not both.

**Turning a character.** The model's front is +z, so in three.js the angle for a movement `dx, dz`
is `holder.rotation.y = Math.atan2(dx, dz)`, and `holder.lookAt(target)` works too (for objects it
points +z; only cameras point −z). In PlayCanvas `lookAt` and `forward` use −z: put the model in a
child entity turned 180° around y. If a character walks backwards, find out which of the two is
wrong and fix that one: the model in Blender when its front isn't −Y, else the angle in the code.
Don't add `Math.PI` on top of a wrong model: the next model then comes out wrong.

In PlayCanvas, change a loaded model's materials on each `render.meshInstances[i].material`;
`render.material` does nothing on these entities.

## 7. Collision

Use the game's own collision system; don't add a physics engine for one asset.

- **Measure the real size** before writing a collider: the triangle count and bounding box you
  printed in Blender, or the GLB itself. Keep **width (x), depth (z) and height (y) separate**;
  never make a long, flat asset square by using its larger side for both.
- **Measure every part.** A model can hold several meshes (a barrel's body and its bands). Use the
  box around all of them, not only the first mesh. In PlayCanvas, after `instantiateRenderEntity`:

```js
const box = new pc.BoundingBox();
entity.findComponents('render').forEach((r, i) =>
  r.meshInstances.forEach((mi, j) => (i || j) ? box.add(mi.aabb) : box.copy(mi.aabb)));
const size = box.halfExtents.clone().mulScalar(2); // world size, with the entity's scale
```

  In three.js: `new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3())`.
- Give the asset a collider of that size, times the placement's scale if you measured unscaled.
  For a bottom-origin asset of height `h` standing at `y`, a box collider's centre is `y + h / 2`.
- If the game's boxes are axis-aligned (most hand-written platformers), turn assets only by
  multiples of 90° (and swap width and depth at 90° and 270°), or the corners won't match the
  box. Otherwise rotate the collider with it.
- Colliders of props standing side by side must not overlap, or the player catches on a seam.
- Decorations the player should pass through get no collider; say which you chose.

## 8. Prove it in the game

First look at it from close by: `game_preview` with `look_at` set to its id in the scene file (or
its name). You get a close-up, its size, where it is and what it stands on, and you hear when
something goes over an edge or is stuck in the ground. Don't look for a small model in
screenshots of the whole game.

Then call `open_preview` and open the page in Chrome. Read `chrome__get_console` first: a failed load
is usually a 404 (wrong path) or a missing import-map entry. Take a screenshot and find the asset
in it. Then test the collider with `chrome__play`. The playtest skill has the rules for honest
test runs; for assets these three matter most:

- **Write down the expected numbers first:** standing on the asset, the player's y is the
  asset's top plus the player's half-height (radius); standing on the ground, it is the ground's
  top plus the same. If the two are close, a landing test can't tell them apart: say so.
- **Landing test:** teleport the player straight above the asset's centre in an `eval` step, set
  its velocity to zero, press **no keys**, and `watch` its y until it settles. Holding a key moves
  the player off the asset while it falls, so the reading is the ground, not the asset.
- **Side test:** put the player **on the ground** (y = ground top + radius) a metre from one side,
  hold the key towards the asset, and watch the position along that axis: it must stop at the
  asset's side plus the radius. Dropping the player from higher up lands it on top instead.

For a character, also **test the front:** walk it in two directions (right, then towards the
camera), take a close-up each time, and check that the face leads. An angle in the code can't tell
you this; only the picture shows where the face is.

Report a collider as working only when a reading matches its expected number; a reading that
equals the ground value means the test missed the asset.

## 9. Edit carefully

Change the game's files with one clean edit per change and read the result back. Don't leave
test pages, harness copies or temporary files in the user's folder unless they asked for them.

## 10. Report

- **Asset:** file path, size, triangles, dimensions in metres, origin.
- **In the game:** where each copy stands, how it loads, its collider.
- **Verified:** what the console, screenshots and playtest numbers showed.
- **Not tested:** everything else, and why.
