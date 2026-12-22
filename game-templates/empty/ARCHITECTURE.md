# {{title}}: architecture

A three.js scene to start any game from: a light, a camera, a loop and a turning cube.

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

## Files

| File | What it does |
|---|---|
| `src/main.js` | Starts everything; the loop |
| `src/view.js` | Renderer, scene, lights, window size |
| `src/input.js` | Keys and mouse: `isDown`, `wasPressed`, `mouse`, `pick` |
| `src/systems/world.js` | The ground and the cube |
| `src/systems/camera.js` | Looking around with the mouse |

## Testing

`game.debug.state()` gives the time, the cube's turn and the camera's place.
`game.debug.screen(x, y, z)` gives a world point in page pixels.
