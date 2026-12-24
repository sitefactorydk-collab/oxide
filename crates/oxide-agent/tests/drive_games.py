"""Plays one game template in Chrome for `real_games.rs`: drive_games.py CHROME TEMPLATE URL."""

import sys

from playwright.sync_api import sync_playwright

chrome, template, url = sys.argv[1:4]
ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
problems = []


def said(message):
    # The software renderer's own remarks aren't the game's.
    if message.type in ("error", "warning") and "GL Driver Message" not in message.text:
        problems.append(f"{message.type}: {message.text}")


def close(a, b, by):
    return abs(a - b) <= by


with sync_playwright() as p:
    page = p.chromium.launch(executable_path=chrome, args=ARGS).new_page(
        viewport={"width": 640, "height": 400}
    )
    page.on("console", said)
    page.on("pageerror", lambda e: problems.append(f"uncaught: {e}"))
    page.on("requestfailed", lambda r: problems.append(f"failed: {r.url}"))
    page.goto(url)
    page.wait_for_function("window.game?.debug && game.time > 0.3", timeout=60_000)
    state = lambda: page.evaluate("JSON.parse(JSON.stringify(game.debug.state()))")
    # Where +z, the front of every model, points in the world.
    front = lambda mesh: page.evaluate(
        f"{mesh}.getWorldDirection({mesh}.position.clone()).toArray()"
    )
    until = lambda js: page.wait_for_function(js, timeout=20_000)

    if template == "empty":
        before = state()["camera"]
        page.mouse.move(300, 200)
        page.mouse.down()
        page.mouse.move(400, 220, steps=4)
        page.mouse.up()
        page.wait_for_timeout(300)
        assert not close(state()["camera"]["x"], before["x"], 0.5), "dragging turns the camera"

    if template == "top-down":
        start = state()["player"]
        x, y = page.evaluate("game.debug.screen(game.player.x + 3, game.player.z + 1)")
        page.mouse.click(x, y)
        until("!game.player.target")
        now = state()["player"]
        assert close(now["x"], start["x"] + 3, 0.2) and close(now["z"], start["z"] + 1, 0.2), now
        page.keyboard.down("KeyA")
        until(f"game.player.x < {start['x'] + 2}")
        assert front("game.player.mesh")[0] < -0.9, "his front leads to the left"
        page.keyboard.up("KeyA")
        # Next to an enemy: a strike hurts it, and it bites back.
        page.evaluate(
            """() => {
              const e = game.enemies[0];
              game.debug.teleport(e.x - 1.5, e.z);
              game.player.facing = Math.PI / 2;
            }"""
        )
        page.keyboard.press("Space")
        until("game.enemies[0].life < 50")
        until("game.enemies[0].chasing")
        page.wait_for_timeout(100)
        assert front("game.enemies[0].mesh")[0] < -0.9, "an enemy looks at the player"
        until("game.player.life < 100")
        until("game.phase === 'lost'")
        page.keyboard.press("KeyR")
        until("game.phase === 'playing' && game.player.life === 100")
        page.evaluate("game.enemies.length = 0")
        until("game.phase === 'won'")

    if template == "platformer":
        until("game.player.grounded")
        page.keyboard.press("Space")
        until("game.player.y > 3.5")
        until("game.player.grounded")
        for key, way in (("KeyA", -1), ("KeyD", 1)):
            page.keyboard.down(key)
            until(f"game.player.vx * {way} > 1")
            page.wait_for_timeout(50)
            assert front("game.player.mesh")[0] * way > 0.9, "the front leads"
            # The nose too, not only the axis.
            nose = page.evaluate(
                "game.player.mesh.children[1].getWorldPosition(game.player.mesh.position.clone()).x"
                " - game.player.mesh.position.x"
            )
            assert nose * way > 0.3, nose
            page.keyboard.up(key)
        # Every platform to the goal, with keys only.
        page.evaluate(
            """() => {
              const at = [[0, 12], [10.5, 4], [17, 4], [23, 3], [29, 4], [38, 8]];
              const key = (type, code) => dispatchEvent(new KeyboardEvent(type, { code }));
              let next = 0;
              const go = () => {
                if (game.phase === "won") return;
                requestAnimationFrame(go);
                const p = game.player;
                const on = at.findIndex(([x, w]) => Math.abs(p.x - x) <= w / 2 + 0.3);
                let to = next === 5 ? 40 : at[next][0];
                if (p.grounded && on >= 0) next = on;
                if (p.grounded && on >= 0 && on < 5) {
                  to = 99;
                  if (p.x > at[on][0] + at[on][1] / 2 - 0.9) {
                    key("keydown", "Space");
                    key("keyup", "Space");
                    next = on + 1;
                  }
                }
                key(to > p.x + 0.2 ? "keydown" : "keyup", "KeyD");
                key(to < p.x - 0.2 ? "keydown" : "keyup", "KeyA");
              };
              go();
            }"""
        )
        page.wait_for_function("game.phase === 'won'", timeout=90_000)
        page.keyboard.press("KeyR")
        page.evaluate("game.debug.teleport(14, 5)")
        until("game.falls === 1 && game.player.x < 0")

    print(f"{template}: {state()}")
    # What is played with real keys and mouse can be repeated, and the level has no faults. (Above,
    # the console changed the game, which can't.)
    page.goto(url)
    page.wait_for_function("window.game?.debug && game.time > 0.3")
    page.keyboard.down("KeyD")
    page.wait_for_timeout(400)
    page.keyboard.press("Space")
    page.keyboard.up("KeyD")
    page.mouse.move(350, 180)
    page.mouse.down()
    page.mouse.move(420, 230, steps=4)
    page.mouse.up()
    page.mouse.wheel(0, 120)
    page.wait_for_timeout(900)
    checked = page.evaluate("oxideGame.check()")
    assert checked["ok"] and "repeating the run" in checked["checked"], checked
    if template == "top-down":
        fight = page.evaluate(
            """oxideGame.run({ seeds: [1, 2] }, async (rt) => {
                 const id = game.enemies[0].id;
                 rt.do("teleport", game.enemies[0].x - 1.5, game.enemies[0].z);
                 rt.do("strike", id);
                 return [rt.ask("sees", id), rt.notes("strike", 1)[0].hit, rt.look("enemies.0.life")];
               })"""
        )
        assert [r["result"] for r in fight] == [[True, True, 25]] * 2, fight
        # A walk that ends at a wall says so, in the answer of the wait that gives up.
        wall = page.evaluate(
            """oxideGame.run({}, async (rt) => {
                 rt.do("walkTo", game.player.x, game.player.z - 500);
                 return rt.runUntil(() => game.player.z < -400, 20000);
               })"""
        )["result"]
        notes = [n for n in wall["lastNotes"] if n["what"] == "blocked"]
        assert not wall["met"] and len(notes) == 1 and notes[0]["who"] == "player", wall
    if template == "platformer":
        jump = page.evaluate(
            """oxideGame.run({}, async (rt) => {
                 await rt.runUntil(() => game.player.grounded);
                 const from = game.player.y;
                 rt.do("run", 1);
                 rt.do("jump");
                 const up = await rt.runUntil(() => game.player.vy < 0);
                 return [up.met, game.player.y - from, rt.notes("jump").length];
               })"""
        )
        assert jump["result"][0] and close(jump["result"][1], 2.9, 0.2), jump
    assert not problems, problems
