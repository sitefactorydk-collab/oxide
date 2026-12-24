# Oxide Game Runtime

`oxide-game.js` gives a game exact time, runs that can be repeated, and answers to questions. It
has no dependencies, draws nothing, and works in any browser. Its types are in `oxide-game.d.ts`.

## In the game

```js
import { createRuntime, note, after } from "oxide-game";

const rt = createRuntime({
  state: game, // plain data is read; 3D objects, page elements and functions are skipped
  init: () => startLevel(game), // runs once, before the first step
  update: (dt) => moveEverything(game, dt), // dt is always 1/60 s
  render: () => draw(game), // only draws, changes nothing
  entities: () => [game.player, ...game.enemies], // each with an id; the player first
  commands: { attack: (id) => strike(game, id), teleport: (x, z) => place(game, x, z) },
  questions: { life: () => game.player.life },
  walkable: (x, z) => Math.abs(x) < 20 && Math.abs(z) < 20,
});
await loadModels(); // files first: loading isn't part of a run
await rt.start();
```

- Import `oxide-game` before every other module of the game.
- `after(ms, fn)` instead of `setTimeout`, for everything that happens in the game.
- `note("attack", { target, result: "missed", because: "too far", distance, range })` wherever the
  code decides something. "Why didn't this hit?" is then a lookup.
- Note a walk that ends at a wall too, once: `note("blocked", { who: "player", x, z })`. A command
  that walks somewhere (`attack`, `walkTo`) otherwise seems to do nothing.
- In steps `Math.random`, `Date.now` and `performance.now` follow the run, so a run can be
  repeated. `new Date()` doesn't.
- Nothing in `update` may depend on what drawing works out. Before a ray test call
  `camera.updateMatrixWorld()`.
- `smooth: () => [camera, hero.mesh]` draws those three.js objects between two steps.
- Save with `localStorage`. Tests get one of their own; IndexedDB and cookies they would share.
- A stand-in for a missing model gets `userData.placeholder = true`.
- `rt.start({ dev: false })` leaves the tools out of a finished game.

## Testing: `window.oxideGame`

Use it in the page's console, or in `eval` steps of `chrome__play`. It is there once the game has
started (`{"until": "window.oxideGame"}`). Let a step end with the call itself, without
`await`: its answer is waited for.

**Look:**

```js
oxideGame.look(); // an overview
oxideGame.look("player"); // a part; also "enemies.0.life"
oxideGame.entities(); // everything that stands somewhere
oxideGame.near("player", 10); // what is within 10 m, nearest first
oxideGame.ask("life"); // one of the game's questions
oxideGame.notes("attack", 5); // the last five attacks, with their reasons
oxideGame.notes(50); // the last fifty notes of any kind
```

**Test in a copy.** This is the best way to measure something. `run` loads the game again, hidden,
from the beginning and with nothing saved, and runs it without drawing: a minute takes a second or
so. The game on the screen and the user's saves aren't touched.

```js
oxideGame.run({ seeds: [1, 2, 3] }, async (rt) => {
  const enemy = game.enemies[0];
  rt.do("teleport", 5, 5);
  rt.do("attack", enemy.id);
  const end = await rt.runUntil(() => enemy.life <= 0 || game.player.life <= 0, 60000);
  return { ms: end.ms, won: enemy.life <= 0, life: game.player.life, why: rt.notes("attack", 3) };
});
```

- The function runs inside the copy. It sees the page's globals (`game`), and nothing from around
  it: give it values with `data`, `run({ data: { x: 5 } }, (rt, data) => …)`.
- The answer is a list with `seed`, `result`, `error` and `used` for each run. With one `seed`
  instead of `seeds` it is a single one.
- Use several seeds when chance matters.
- `runUntil` gives up after its milliseconds of game time: check `met`. `lastNotes` then has the
  latest notes, which may say why. `alreadyTrue` means the condition held before the first step, so
  it proves nothing.
- `saves: "current"` starts with what the user has saved.

**Hold the game on the screen:**

```js
oxideGame.hold(); // nothing moves
oxideGame.do("teleport", 3, 4); // a command; its arguments are plain data, ids instead of things
oxideGame.step(30); // half a second, at once
oxideGame.go(); // runs on
```

**Moments.** A moment is a point in a run that can be gone back to.

```js
oxideGame.moment("before the fight");
```

```js
oxideGame.run({ from: "before the fight" }, async (rt) => {
  await rt.runUntil(() => game.enemies.length === 0, 60000);
  return rt.look("player");
});
```

`oxideGame.goTo("before the fight")` loads the page again and holds the game there, to look at it.
A moment repeats the same keys, clicks and commands, so it still works after a change to the code:
`replay` in the answer of `run`, or `oxideGame.replayed` after `goTo`, says whether everything came
out as before and, if not, when and where it first differs.

**Find faults:**

```js
oxideGame.check();
```

It looks for runs that can't be repeated, models that failed to load, positions that aren't
numbers or are off the map, things inside walls, and places that can't be reached. `skipped` says
what it couldn't look at, and why.

## What a result proves

- Every answer has `used`. **Commands call the game's own functions**, so they prove rules and
  numbers. They don't prove that a click or a key works: only real input does (`click` and `press`
  steps in `chrome__play`). Say which one you used.
- Change the game with commands. Values changed from outside (`game.player.life = 5`) can't be
  repeated, and the answer has a warning.
- After you change a file, `run` uses the new files at once. The game on the screen needs a reload.
