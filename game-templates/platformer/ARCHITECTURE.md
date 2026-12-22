# {{title}}: architecture

A platformer in three.js with Rapier for the physics: run, jump, reach the goal.

## Rules

- **No build step.** Plain ES modules, loaded by `index.html`. The import map there names the
  libraries; both `import * as THREE from "three"` and `three/addons/…` work.
- **Numbers live in `src/config.js`.** No speed, size, time or colour is written anywhere else.
- **State lives in `src/state.js`:** one object, `game`. Systems read and change it.
- **A system is a module** in `src/systems/` with `init(game)` and, when it does something each
  frame, `update(game, dt)`. `src/main.js` lists them in the order they run. `dt` is in seconds.
- **Models load before any `init`.** List them in `MODELS` in `src/assets.js`, put the files in
  `assets/models/`, and get copies with `model(name)`.
- **The HUD is HTML** over the canvas. Change the page only when what it shows has changed.
- **`window.game`** is the state, with helpers in `game.debug` (`src/debug.js`). When you add a
  mechanic, add what a test needs to see it to `game.debug.state()`.
- Leave `lib/` alone. It has three.js r188 with `OrbitControls`, `GLTFLoader`,
  `BufferGeometryUtils` and `SkeletonUtils`; other addons aren't there.
- **Physics steps are fixed** (1/60 s). What moves by physics goes in a function given to
  `onStep()` (`src/systems/physics.js`), not in `update()`. Read key presses in `update()`.
- `lib/rapier/` has Rapier 0.21 (`@dimforge/rapier3d-compat`).

## Files

| File | What it does |
|---|---|
| `src/main.js` | Starts everything; the loop |
| `src/view.js` | Renderer, scene, lights, window size |
| `src/input.js` | Keys and mouse: `isDown`, `wasPressed`, `mouse`, `pick` |
| `src/systems/physics.js` | Rapier's world and its fixed steps |
| `src/systems/level.js` | The platforms, the start and the goal |
| `src/systems/player.js` | Running and jumping on Rapier's character controller |
| `src/systems/rules.js` | Falling, winning, `restart` |
| `src/systems/camera.js`, `src/systems/hud.js` | The camera; falls and messages |

- The game is played in the plane z = 0; y is up. `player.x` and `player.y` are its middle, so
  standing on a platform its `y` is the platform's top plus 0.85 (and a gap of about 0.02).
- A jump is about 3 m high and 6 m wide. Keep gaps between platforms smaller than that.

## Testing

`game.debug.state()` gives the phase, the falls and the player's position and speed.
`game.debug.screen(x, y)` gives a point of the level in page pixels, `teleport(x, y)` moves the
player, `restart()` starts again.
