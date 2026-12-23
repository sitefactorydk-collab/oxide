"""Tests the game runtime in Chrome for `real_games.rs`: drive_runtime.py CHROME URL FOLDER DOC."""

import re
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

chrome, url, folder, doc = sys.argv[1:5]
folder = Path(folder)
ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
problems = []


def said(message):
    if message.type in ("error", "warning"):
        problems.append(f"{message.type}: {message.text}")


with sync_playwright() as p:
    context = p.chromium.launch(executable_path=chrome, args=ARGS).new_context(
        viewport={"width": 640, "height": 400}
    )

    def opened(page_name, wait="window.oxideGame?.status().step > 3"):
        page = context.new_page()
        page.on("console", said)
        page.on("pageerror", lambda e: problems.append(f"uncaught: {e}"))
        page.goto(url + page_name)
        page.wait_for_function(wait, timeout=60_000)
        return page

    def again(page, call):
        """A call that loads the page again; then a test is there, held."""
        page.evaluate(call)
        page.wait_for_function(
            "window.oxideGame?.status().test && oxideGame.status().held && window.loads !== 'old'",
            timeout=60_000,
        )

    page = opened("test-runtime.html")
    ev = page.evaluate

    # Live play goes on by itself; held, nothing moves; steps are exact.
    assert not ev("oxideGame.status().held")
    a = ev("oxideGame.hold()")
    page.wait_for_timeout(200)
    b = ev("oxideGame.status()")
    assert a["step"] == b["step"] and b["held"], (a, b)
    assert ev("[game.steps, oxideGame.step(90).step, game.steps]") == [
        a["step"],
        a["step"] + 90,
        a["step"] + 90,
    ]
    assert ev("game.dts.size") == 1
    page.wait_for_timeout(100)
    assert ev("oxideGame.status().step") == a["step"] + 90
    assert ev("oxideGame.go().held") is False
    page.wait_for_function(f"game.steps > {a['step'] + 95}")
    # About 60 steps a second, whatever the screen does.
    took = ev(
        """async () => {
          const from = [game.steps, performance.now()];
          await new Promise((r) => setTimeout(r, 1500));
          return (game.steps - from[0]) / ((performance.now() - from[1]) / 1000);
        }"""
    )
    assert 50 < took < 66, took

    # The time and chance of the run in steps, the real ones outside.
    assert ev("Math.abs(Date.now() - new Date().getTime()) < 50")
    assert ev("oxideGame.look('clock.perSecond')") == 1000

    # The same seed and orders: the same state, a hundred times. Another seed: another one.
    fight = """async (rt) => {
      rt.do("throwDice", 3);
      await rt.runUntil(() => game.dice.length >= 40, 5000);
      return JSON.stringify([game.dice, game.bodies, game.steps]);
    }"""
    many = ev(f"oxideGame.run({{ seeds: Array(100).fill(7) }}, {fight})")
    assert len({r["result"] for r in many}) == 1 and not many[0].get("error"), many[0]
    other = ev(f"oxideGame.run({{ seed: 8 }}, {fight})")
    assert other["result"] != many[0]["result"]
    assert "clicks weren't tested" in other["used"] and other["test"], other
    assert ev("document.querySelectorAll('iframe').length") == 0

    # A run that takes too long says so, and one that waits for nothing too.
    r = ev(
        """oxideGame.run({}, async (rt) =>
             [await rt.runUntil(() => false, 500), await rt.runUntil(() => true, 500)])"""
    )["result"]
    assert (r[0]["met"], r[0]["ms"]) == (False, 500), r
    assert (r[1]["met"], r[1]["alreadyTrue"], r[1]["ms"]) == (True, True, 0), r
    # What isn't in the copy is explained.
    r = ev("(() => { const here = 1; return oxideGame.run({}, () => here); })()")
    assert "`data`" in r["error"], r
    assert ev("oxideGame.run({ data: { x: 5 } }, (rt, d) => d.x + 1)")["result"] == 6

    # Real keys, mouse and wheel, then back to that moment: everything as it was.
    page.close()
    page = opened("test-runtime.html")
    ev = page.evaluate
    ev("localStorage.setItem('best', '12')")
    page.mouse.move(100, 80)
    page.mouse.down()
    page.mouse.move(200, 150, steps=5)
    page.mouse.up()
    page.keyboard.down("KeyD")
    page.wait_for_timeout(300)
    page.keyboard.up("KeyD")
    page.mouse.wheel(0, 240)
    page.click("#plus")
    page.wait_for_function("game.wheel === 240 && game.plus === 1")
    ev("oxideGame.do('later', 700)")
    page.wait_for_timeout(200)
    m = ev("oxideGame.moment('after input')")
    assert m["used"].startswith("1 command, ") and "real key" in m["used"], m
    ev("oxideGame.hold()")
    state = "JSON.stringify([game.bodies, game.wheel, game.plus, game.heard])"
    copy = ev(f"oxideGame.run({{ from: 'after input' }}, () => {state})")
    assert copy["replay"]["same"], copy["replay"]
    # A timer set before the moment goes off after it, once.
    for _ in range(2):
        r = ev(
            """oxideGame.run({ from: 'after input' }, (rt) => {
                 const before = game.late; rt.step(60); return [before, game.late]; })"""
        )
        assert r["result"] == [0, 1], r

    # The player's saves: a test starts from the ones the run started from, and its own never
    # reach them. This run began before 'best' was saved.
    r = ev("oxideGame.run({ from: 'after input' }, (rt) => { rt.do('save', 99); return localStorage.best; })")
    assert r["result"] == "99", r
    r = ev("oxideGame.run({ saves: 'current' }, () => localStorage.getItem('best'))")
    assert r["result"] == "12", r
    r = ev("oxideGame.run({}, () => [localStorage.getItem('best'), localStorage.length])")
    assert r["result"] == [None, 0], r
    assert ev("localStorage.getItem('best')") == "12"

    # The page itself goes back too.
    ev("window.loads = 'old'")
    again(page, "oxideGame.goTo('after input')")
    assert ev("oxideGame.replayed.same"), ev("oxideGame.replayed")
    assert ev(state) == copy["result"]
    ev("oxideGame.do('save', 50)")
    assert ev("localStorage.getItem('best')") == "50"
    # From there it can be left for another test, and a plain reload is the player's own game.
    ev("window.loads = 'old'")
    again(page, "oxideGame.restart({ seed: 5 })")
    assert ev("[oxideGame.status().seed, oxideGame.status().step]") == [5, 0]
    page.reload()
    page.wait_for_function("window.oxideGame?.status().step > 3")
    assert ev("[oxideGame.status().test, localStorage.getItem('best')]") == [False, "12"]

    # After a change to the code the moment says where the runs part.
    code = folder / "test-runtime.js"
    source = code.read_text("utf-8")
    code.write_text(source.replace("push: 3", "push: 4"), "utf-8", newline="\n")
    r = ev("oxideGame.run({ from: 'after input' }, () => 0)")["replay"]
    assert not r["same"] and r["start"][0] == {"path": "config.push", "was": 3, "now": 4}, r
    assert any(c["path"].startswith("bodies.0.") for c in r["parts"]["changes"]), r
    assert r["note"]["was"]["what"] == "push" and r["note"]["now"]["by"] == 4, r
    assert "config.push 3 → 4" in r["text"], r["text"]
    code.write_text(source, "utf-8", newline="\n")

    # Changes from outside are said.
    ev("oxideGame.hold()")
    ev("game.bodies[0].x = 77")
    s = ev("oxideGame.step(1)")
    assert "bodies.0.x was changed from outside" in s["warnings"][0], s

    # Each check finds what is planted, and nothing on a good level.
    page.close()
    page = opened("test-runtime.html")
    ev = page.evaluate
    r = ev("oxideGame.check()")
    assert r["ok"] and not r["skipped"] and len(r["checked"]) == 4, r
    for plant, kind, words in (
        ("chance", "repeat", "can't be repeated"),
        ("drawing", "repeat", "outside its steps"),
        ("nan", "position", "bodies.1.x"),
        ("off", "position", "off the map"),
        ("wall", "wall", '"stone" is inside a wall'),
        ("closed", "reach", "can't walk to \"exit\""),
        ("model", "model", "assets/none.glb couldn't be loaded"),
        ("standin", "model", '"stone" is drawn with a placeholder'),
    ):
        planted = opened(f"test-runtime.html?plant={plant}")
        planted.wait_for_function("oxideGame.status().step > 40")
        r = planted.evaluate("oxideGame.check()")
        found = [f for f in r["findings"] if f["kind"] == kind and words in f["text"]]
        assert found and all(f["kind"] == kind for f in r["findings"]), (plant, r)
        planted.close()
    problems[:] = [x for x in problems if "404" not in x and "none.glb" not in x]

    # A finished game has no tools and plays the same.
    done = opened("test-runtime.html?dev=false", "window.game?.steps > 30")
    assert done.evaluate("[typeof oxideGame, game.dts.size]") == ["undefined", 1]
    done.close()

    # Oxide's stepped recordings take over the page's clock and give it back; both go on.
    clock = """(() => { const T = { now: performance.now.bind(performance), date: Date.now.bind(Date) };
      let at = null; performance.now = () => at ?? T.now(); Date.now = () => T.date();
      window.tick = (ms) => (at = (at ?? T.now()) + ms); })()"""
    ev(clock)
    page.wait_for_timeout(200)
    r = ev("[oxideGame.look('clock.perSecond'), performance.now() > 0, tick(5) > 0]")
    assert r == [1000, True, True], r
    r = ev("oxideGame.check()")
    assert r["ok"], r

    # Every example in GAME-RUNTIME.md runs.
    text = Path(doc).read_text("utf-8")
    first, *rest = re.findall(r"```js\n(.*?)```", text, re.S)
    (folder / "test-doc.js").write_text(first, "utf-8", newline="\n")
    page = opened("test-doc.html")
    cdp = context.new_cdp_session(page)
    answers = []
    for example in rest:
        # Exactly as an eval step of chrome__play runs it.
        got = cdp.send(
            "Runtime.evaluate",
            {
                "expression": "{\n" + example + "\n}",
                "returnByValue": True,
                "awaitPromise": True,
                "timeout": 2000,
            },
        )
        assert "exceptionDetails" not in got, (example, got)
        answers.append(got["result"].get("value"))
        print(example.split("\n")[0], "→", str(answers[-1])[:200])
    look, runs, held, moment, back, faults = answers
    assert [r["result"]["won"] for r in runs] == [True] * 3, runs
    assert moment["name"] == "before the fight" and back["replay"]["same"], (moment, back)
    assert "checked" in faults and look is not None and held["held"] is False, (faults, held)

    assert not problems, problems
    print("runtime: ok")
