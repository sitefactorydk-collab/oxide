---
name: playtest
description: Playtests a browser game or an interactive web page in Chrome and reports how it plays, with frames as evidence. Use when the user asks to test, try, play or check a game or interactive page.
license: MIT
---

# Playtest

Test like a player, then report like a tester. Every claim needs evidence you saw in this chat.

1. **Open it.** For files in a shared folder call `open_preview` and open the address with
   `chrome__navigate`. Check `chrome__get_console` for errors before anything else.
2. **Read the code first.** Find the controls, the goal, and the variables worth watching: the
   player's position, speed, grounded state, score, lives, the game state, platform positions.
   Top-level `const`/`let` in a classic script can be read by name (`player.getPosition().y`).
   Values inside modules or closures can't; say so and rely on frames.
3. **Use the right part of `chrome__play` for each job:**
   - **Setup, teleports, cheats, resets:** an `{"eval": "..."}` step, once. Never `type` (it
     presses real keys in the game) and never inside `watch`.
   - **Looking things up:** an eval step's result comes back in full up to 1,500 characters
     (6,000 per run). Return what you need from the step itself, e.g.
     `{"eval": "JSON.stringify({keys: Object.keys(asset.resource), n: list.length})"}`, instead of
     storing it on `window` and reading it back one piece per playtest.
   - **Watching:** `watch` expressions only read. They run at every reading (every 100 ms by
     default), so anything that changes the page there runs again and again and fakes results.
   - **Moving:** hold a key until something is true, instead of guessing times:
     `{"down":"KeyW"},{"until":"player.getPosition().z < -5","timeout":3000},{"up":"KeyW"}`.
     Add `"stop": true` when the rest of the run makes no sense without it.
   - **Clicking a thing on the page:** don't work out screenshot pixels yourself. Give the step
     an expression that returns its point in page pixels, read just before the click:
     `{"click": "game.debug.screen(enemy.pos.x, enemy.pos.z)"}` (a helper the game provides
     that projects a world point to the screen), or a CSS selector for an element:
     `{"click": "#inventory .slot[data-index='0']"}`.
   - **Cost:** while you tune moves use `"frames": {"max": 0}` (numbers only). Ask for frames
     when you need to see the page.
   - **Something you can't find:** if a thing is small, hidden or not where you expect it, and
     the chat has `game_preview`, call that with `look_at` set to its id: one call says its size,
     its place and what it stands on, with a close-up. Don't read the game's objects one by one.
   - **A close look:** to see a character or an object up close (which way a sword swings,
     whether a door opens), use `"frames": {"around": "game.debug.screen(x, z)", "size": 320}`
     with the game's own screen-point helper or a CSS selector: each frame is a sharp square
     around that point, following it as it moves. Don't move the game's camera (many games set
     it again every frame) and don't download, save or crop pictures.
   - **Anything fast** (a swing, a hit, a jump, an animation): record once instead of guessing
     when to take frames. `"record": {"fps": 30}` records the timed part densely (up to 600
     frames and 20 s; `"duration_ms"` keeps recording after the last step), with your `watch`
     values read at every frame. The stepped clock (the default) moves the game's time exactly
     1000/fps ms per frame, so nothing is missed between frames; step times, key holds and
     `until` count in game time. The result has numbers and the busiest moments, no pictures.
     Then ask `chrome__frames` for the frames that settle it, e.g.
     `{"from_ms": 1200, "to_ms": 1500, "count": 6}`. Look again at other frames as often as you
     need. Don't replay the same scene just to re-time frames, and don't build your own
     per-frame sampler in an eval step (a `requestAnimationFrame` loop pushing values into a
     list): `record` with `watch` does that, with a picture per frame.
   - **A close look at something small or fast** (which way a sword swings): record with
     `record.around` set to the game's screen-point helper,
     `"record": {"fps": 30, "around": "game.debug.screen(sk.x, sk.z)", "size": 320}`. Each
     recorded frame is then a sharp close-up at screen resolution that follows the character;
     crops of full recorded frames are only as sharp as `max_side` and often too blurry to
     tell. The busiest moments then measure motion near that point, not torch flicker
     elsewhere.
   - **Anything timed** (a fight, a chase, a door that closes): do it inside **one** call, e.g.
     click the floor, `until` the enemy is visible, click its body, `until` the fight is over.
     A call may take 60 s (20 s with a recording). It ends with the page's clock held (`hold`,
     default `"auto"` for games): nothing moves while you think, and the next call releases it
     at its start. Between calls without a hold (`"hold": false`), the game runs on and an enemy
     may kill the hero while you think.
   - **Where clicks land:** the timeline names the element under each mouse step
     (`on #orb-frame (inside #life-orb)`). When clicking floor points or enemies, set
     `"click_on": "#game-canvas"` (the game's canvas) so a click that would hit the HUD is
     skipped and named instead of drinking a potion.
   - **`until` that waits for nothing:** an `until` that is already true when its step begins
     proves nothing; the timeline says "already true when the step began". Make sure its
     condition can be false at the start.
   - **A short window:** when the page is short, fixed UI covers more of it and things near the
     bottom edge go off screen; `"viewport": {"width": 1280, "height": 800}` gives a taller page
     until the reply ends.
4. **One control at a time.** Walk, jump, double jump, each in its own short run, reading the
   watched numbers: did the player move, how far, how high?
5. **Each mechanic on its own, from a clean start.** Reset (eval, or `chrome__navigate`
   "reload") before each experiment. To test a platform, teleport onto it where it is _now_:
   read its position in the same eval that moves the player
   (`const p = platform.getPosition(); player.setPosition(p.x, p.y + 0.65, p.z)`), then watch
   with nothing else changing the player.
6. **Test the test.** Before checking a suspected bug, write down what result would show it is
   _not_ a bug, and don't assume the outcome. Watch the test's precondition too: to check that a
   platform carries the player, watch the player's position relative to the platform
   (`player.getPosition().x - platform.getPosition().x`), so a failed setup can't look like a bug.
7. **Read the numbers carefully.** Look at the readings around a min or max before using it. The
   summary names sudden changes: a respawn, teleport or reset, or an instant game event such as
   a bounce or a hit. Check which: a respawn at the start is not a jump height, but a bounce's
   launch speed is the bounce working.
8. **Play for real.** Try to reach the goal in several calls, reading the numbers between them.
   Try the edges too: falling off, hitting enemies, restarting.
9. **After changing the game's files, reload the page** (`chrome__navigate` to the same address)
   before testing again; the open page still runs the old code, and Oxide says so when it
   notices.
10. **The user's own steps:** when the user gives an exact `chrome__play` call, run it as written
   (extra setup steps are fine). When they ask for a run from a fresh load, do it **before**
   changing any file.
11. **Before reporting a bug,** rule out your own setup (a teleport, a cheat, state left from an
   earlier run) and confirm it with a clean run. If the numbers don't show it, it isn't a bug yet.
12. **Report** only what this playtest showed (mark anything from an earlier one as earlier), in this order:
   - **Works:** each control and mechanic, with the watched numbers or frame that show it.
   - **Broken:** each bug, how to repeat it, what you expected and what happened, with numbers.
   - **Feel:** too fast, floaty, hard, unclear? Be specific (jump height in units, time to cross).
   - **Not tested:** everything you didn't see with your own numbers or frames, and why. Always
     include this section, even when it's short.
   Write a result into a file (a ticked box, "proven", "verified") only with the playtest line
   that shows it: the call number and its timeline line or watched value.

Don't write test files into the user's folder.
