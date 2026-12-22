# {{title}}: architecture

A top-down action game in three.js: the player walks a small map and strikes the enemies that
chase him.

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
| `src/systems/map.js` | The map as letters; `move`, `blocked` and `clearLine` for walls |
| `src/systems/player.js` | Walking, turning, striking |
| `src/systems/enemies.js` | Seeing, chasing, biting; `hurt` |
| `src/systems/rules.js` | Winning, losing, `restart` |
| `src/systems/camera.js`, `src/systems/hud.js` | The camera; life, count and messages |

- The floor is the plane y = 0; positions are `x` and `z`. The map's middle is at 0, 0.
- Bodies are round and collide with whole tiles. Use `move()` for everything that walks.
- Nothing finds its way around walls: the player and the enemies walk straight.

## Testing

`game.debug.state()` gives the phase, the player and every enemy as numbers.
`game.debug.screen(x, z)` gives a point on the floor in page pixels, `teleport(x, z)` moves the
player, `restart()` starts again.
