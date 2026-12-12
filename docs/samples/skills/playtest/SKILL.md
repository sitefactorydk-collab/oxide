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
   - **Watching:** `watch` expressions only read. They run at every reading (every 100 ms by
     default), so anything that changes the page there runs again and again and fakes results.
   - **Moving:** hold a key until something is true, instead of guessing times:
     `{"down":"KeyW"},{"until":"player.getPosition().z < -5","timeout":3000},{"up":"KeyW"}`.
     Add `"stop": true` when the rest of the run makes no sense without it.
   - **Cost:** while you tune moves use `"frames": {"max": 0}` (numbers only). Ask for frames
     when you need to see the page.
4. **One control at a time.** Walk, jump, double jump, each in its own short run, reading the
   watched numbers: did the player move, how far, how high?
5. **Each mechanic on its own, from a clean start.** Reset (eval, or `chrome__navigate`
   "reload") before each experiment. To test a platform, teleport onto it with eval, then watch
   with nothing else changing the player.
6. **Play for real.** Try to reach the goal in several calls, reading the numbers between them.
   Try the edges too: falling off, hitting enemies, restarting.
7. **Before reporting a bug,** rule out your own setup (a teleport, a cheat, state left from an
   earlier run) and confirm it with a clean run. If the numbers don't show it, it isn't a bug yet.
8. **Report**, in this order:
   - **Works:** each control and mechanic, with the watched numbers or frame that show it.
   - **Broken:** each bug, how to repeat it, what you expected and what happened, with numbers.
   - **Feel:** too fast, floaty, hard, unclear? Be specific (jump height in units, time to cross).
   - **Not tested:** everything you didn't see with your own numbers or frames, and why.

Don't write test files into the user's folder.
