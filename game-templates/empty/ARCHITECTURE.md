# {{title}}: architecture

A three.js scene to start any game from: a light, a camera, a loop and a turning cube.

## Rules

- **No build step.** Plain ES modules, loaded by `index.html`. The import map there names the
  libraries; both `import * as THREE from "three"` and `three/addons/…` work.
- **Numbers live in `src/config.js`,** except where things stand: no speed, size, time or colour is
  written in other code.
- **State lives in `src/state.js`:** one object, `game`. Systems read and change it.
- **A system is a module** in `src/systems/` with `init(game)` and, when it does something each
  frame, `update(game, dt)`. `src/main.js` lists them in the order they run. `dt` is in seconds, always 1/60.
- **Time belongs to the runtime** (`lib/oxide-game/`, how to use it: `GAME-RUNTIME.md` there).
  `src/main.js` gives it `update(dt)`, which moves the game by exactly 1/60 s, and `render()`,
  which only draws. Use `after(ms, fn)` from `"oxide-game"` instead of `setTimeout`, and
  `note(what, {...})` wherever the code decides something (a hit, a miss and why). List what moves
  in `smooth` in `src/main.js`.
- **What stands where is in `scenes/level.json`,** not in code: see Scenes below.
- **Models load before any `init`.** Put the files in `assets/models/`. The scene file's models load
  with it; list the ones the code places in `MODELS` in `src/assets.js` and get copies with
  `model(name)`.
- **A character's model** comes from `character(name, height)` in `src/assets.js`: exactly that
  tall, feet at the object's position. Don't work out a scale yourself.
- **What walks by itself stays on what it stands on.** Work out its limits from that thing's box
  (`entity(game, "platform-1").box`: `center` and `half`), less half its own width; don't guess a
  distance. Put its feet on the box's top.
- **The front is +z.** Every character's mesh or model faces +z when it isn't turned (that is −Y in
  Blender), and `rotation.y = Math.atan2(dx, dz)` turns it towards a movement. A model that walks
  backwards is fixed in Blender, not with an extra `Math.PI` here.
- **The HUD is HTML** over the canvas. Change the page only when what it shows has changed.
- **`window.game`** is the state, with helpers in `game.debug` (`src/debug.js`). When you add a
  mechanic, add what a test needs to see it to `game.debug.state()`.
- Leave `lib/` alone. It has three.js r188 with `OrbitControls`, `GLTFLoader`,
  `BufferGeometryUtils` and `SkeletonUtils`; other addons aren't there.

## Files

| File | What it does |
|---|---|
| `src/main.js` | Starts everything; the loop |
| `scenes/level.json` | What stands where |
| `src/scene.js` | Loads it: `game.entities`, `entity(game, id)`, `tagged(game, tag)` |
| `src/view.js` | Renderer, scene, lights, window size |
| `src/input.js` | Keys and mouse: `isDown`, `wasPressed`, `mouse`, `pick` |
| `src/systems/world.js` | Turns the cube |
| `src/systems/camera.js` | Looking around with the mouse |

## Scenes

`scenes/level.json` lists entities. `src/scene.js` loads their models, puts them into the world and
fills `game.entities`.

```json
{ "id": "crate-1", "model": "assets/models/crate.glb", "position": [4, 0, -2], "collider": "box" }
```

| Field | Meaning |
|---|---|
| `id` | Its name, once in the file |
| `model` or `shape` | A `.glb` file, or `box`, `sphere`, `cylinder`, `cone`, `plane`. With neither it only marks a place |
| `position` | `[x, y, z]` in metres, y up. A shape's middle is there, a model's origin |
| `rotation`, `scale` | `[x, y, z]` in degrees; 1 is the size as made. A shape is 1 m large, so its scale is its size |
| `collider` | `"box"`: bodies stop at the box around it |
| `tags` | Words the code looks for |
| `props` | The game's own values. `color` is a shape's colour |

`src/systems/world.js` turns `cube`.

Things the code makes for an entity (a character, an enemy) call `standsFor(object, entity)`, so
they can be told apart in Oxide's Scene view.

## Testing

`game.debug.state()` gives the time, the cube's turn and the camera's place.
`game.debug.screen(x, y, z)` gives a world point in page pixels.

`window.oxideGame` runs the game exactly, in no time and without touching the user's saves; use it
for rules and numbers, and real keys and clicks for how it feels. `GAME-RUNTIME.md` has the
examples. This game's commands: `turn(degrees)`; its question: `turned()`. When you add a mechanic, add its
command, and notes that say why things happen, in `src/debug.js` and where it is decided.
