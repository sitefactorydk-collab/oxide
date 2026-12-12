---
name: playtest
description: Playtests a browser game or an interactive web page in Chrome and reports how it plays, with frames as evidence. Use when the user asks to test, try, play or check a game or interactive page.
license: MIT
---

# Playtest

Test like a player, then report like a tester.

1. **Open it.** For files in a shared folder call `open_preview` and open the address with
   `chrome__navigate`. Check `chrome__get_console` for errors before anything else.
2. **Read the code first.** Find the controls (which keys, the mouse), the goal, and the
   variables worth watching: the player's position, speed, score, lives, the game state. Use
   them as `watch` expressions in `chrome__play` (for example `player.getPosition().y`). If
   they aren't reachable from the page (inside a closure or a module), say so and rely on the
   frames.
3. **One control at a time.** Use `chrome__play` with held keys, not `chrome__press_key`:
   - walk: `[{"down":"KeyD"},{"wait":600},{"up":"KeyD"}]`
   - jump: `[{"press":"Space","ms":120},{"wait":900}]`
   - running jump: `[{"down":"KeyD"},{"wait":250},{"press":"Space","ms":150},{"wait":700},{"up":"KeyD"}]`
   After each, check the watched numbers and the frames: did the player move, how far, how high?
4. **Play for real.** Try to reach the goal in several calls, a move or two per call, reading the
   frames between calls. Try the edges too: falling off, hitting enemies, restarting.
5. **Report**, in this order:
   - **Works:** each control and mechanic you saw working, with the frame or numbers that show it.
   - **Broken:** each bug with steps to repeat it, what you expected and what happened.
   - **Feel:** too fast, floaty, hard, unclear? Be specific (jump height in units, time to cross).
   - **Not tested:** what you couldn't reach or check, and why.

Don't write test files into the user's folder, and don't call a mechanic broken until the
watched numbers agree with what the frames show.
