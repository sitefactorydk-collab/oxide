# {{title}}: architecture

A platformer in three.js with Rapier for the physics: run, jump, reach the goal.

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
  tall, feet at the object's position. Don't work out a scale yourself. The player's body is
  1.7 m tall, 2 × (`halfHeight` + `radius`), and its feet are half of that below `player.y`.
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
- **What moves by physics** goes in a function given to `onStep()` (`src/systems/physics.js`); it
  runs once in every step, before Rapier's own.
- `lib/rapier/` has Rapier 0.21 (`@dimforge/rapier3d-compat`).

## Files

| File | What it does |
|---|---|
| `src/main.js` | Starts everything; the loop |
| `scenes/level.json` | What stands where |
| `src/scene.js` | Loads it: `game.entities`, `entity(game, id)`, `tagged(game, tag)` |
| `src/view.js` | Renderer, scene, lights, window size |
| `src/input.js` | Keys and mouse: `isDown`, `wasPressed`, `mouse`, `pick` |
| `src/systems/physics.js` | Rapier's world and its steps |
| `src/systems/level.js` | Colliders, the start and the goal from the scene |
| `src/systems/player.js` | Running and jumping on Rapier's character controller |
| `src/systems/rules.js` | Falling, winning, `restart` |
| `src/systems/camera.js`, `src/systems/hud.js` | The camera; falls and messages |

- The game is played in the plane z = 0; y is up. `player.x` and `player.y` are its middle, so
  standing on a platform its `y` is the platform's top plus 0.85 (and a gap of about 0.02).
- A jump is about 3 m high and 6 m wide. Keep gaps between platforms smaller than that.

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

The player starts at the entity tagged `player` (its middle), and the goal is at the one tagged
`goal`. Every solid entity is a fixed collider in Rapier.

Things the code makes for an entity (a character, an enemy) call `standsFor(object, entity)`, so
they can be told apart in Oxide's Scene view.

## Testing

`game.debug.state()` gives the phase, the falls and the player's position and speed.
`game.debug.screen(x, y)` gives a point of the level in page pixels, `teleport(x, y)` moves the
player, `restart()` starts again.

`window.oxideGame` runs the game exactly, in no time and without touching the user's saves; use it
for rules and numbers, and real keys and clicks for how it feels. `GAME-RUNTIME.md` has the
examples. This game's commands: `run(1)`, `run(0)`, `jump()`, `teleport(x, y)`, `restart()`; its question: `toGoal()`. When you add a mechanic, add its
command, and notes that say why things happen, in `src/debug.js` and where it is decided.
